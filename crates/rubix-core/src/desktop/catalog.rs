use super::{
    albums::{text, Catalog},
    cache::{self, atomic_json, read_json},
    providers::{Keys, Providers},
};
use crate::{
    config::ServerConfig,
    navidrome::{Navidrome, Params, Session},
};
use futures_util::{stream, StreamExt, TryStreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::sync::{Mutex as AsyncMutex, Notify};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub automatic: bool,
    pub offsets: HashMap<String, f64>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            automatic: true,
            offsets: HashMap::new(),
        }
    }
}
#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub running: bool,
    pub operation: String,
    pub completed: usize,
    pub total: usize,
    pub error: Option<String>,
    pub finished_at: u64,
    pub generation: u64,
}
struct Scan {
    progress: Progress,
    notify: Arc<Notify>,
}
pub struct Library {
    pub api: Arc<Navidrome>,
    pub providers: Arc<Providers>,
    root: PathBuf,
    catalogs: AsyncMutex<HashMap<String, Arc<AsyncMutex<Catalog>>>>,
    scans: Mutex<HashMap<String, Scan>>,
    pub settings: Mutex<Settings>,
    jobs: Mutex<HashMap<String, Progress>>,
}
pub fn namespace(server: &ServerConfig) -> String {
    cache::hash(&format!("{}\n{}", server.url, server.username))
}
impl Library {
    pub fn new(root: PathBuf, api: Arc<Navidrome>) -> Result<Arc<Self>, String> {
        let settings = read_json(&root.join("library-settings.json"), 2 * 1024 * 1024)
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        Ok(Arc::new(Self {
            providers: Providers::new(root.join("enrichment"))?,
            api,
            root,
            catalogs: AsyncMutex::new(HashMap::new()),
            scans: Mutex::new(HashMap::new()),
            settings: Mutex::new(settings),
            jobs: Mutex::new(HashMap::new()),
        }))
    }
    fn path(&self, ns: &str) -> PathBuf {
        self.root
            .join("library")
            .join(cache::hash(ns))
            .join("catalog.json")
    }
    pub async fn catalog(&self, ns: &str) -> Arc<AsyncMutex<Catalog>> {
        let mut catalogs = self.catalogs.lock().await;
        if let Some(c) = catalogs.get(ns) {
            return c.clone();
        }
        if catalogs.len() >= 4 {
            if let Some(old) = catalogs.keys().find(|key| key.as_str() != ns).cloned() {
                catalogs.remove(&old);
            }
        }
        let path = self.path(ns);
        let loaded = tokio::task::spawn_blocking(move || {
            read_json(&path, 128 * 1024 * 1024)
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default()
        })
        .await
        .unwrap_or_default();
        let cat = Arc::new(AsyncMutex::new(loaded));
        catalogs.insert(ns.to_string(), cat.clone());
        cat
    }
    async fn persist(&self, ns: &str, cat: &Catalog) -> Result<(), String> {
        let cat = cat.clone();
        let path = self.path(ns);
        tokio::task::spawn_blocking(move || {
            atomic_json(&path, &cat, 128 * 1024 * 1024)?;
            let parent = path
                .parent()
                .and_then(std::path::Path::parent)
                .ok_or("Invalid catalog directory.")?;
            let mut files = Vec::new();
            if let Ok(dirs) = std::fs::read_dir(parent) {
                for dir in dirs.flatten() {
                    if !dir.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                        continue;
                    }
                    let file = dir.path().join("catalog.json");
                    if let Ok(meta) = file.metadata() {
                        files.push((
                            file,
                            meta.len(),
                            meta.modified().unwrap_or(std::time::UNIX_EPOCH),
                        ));
                    }
                }
            }
            files.sort_by_key(|f| f.2);
            let mut bytes: u64 = files.iter().map(|f| f.1).sum();
            let mut count = files.len();
            for (file, size, _) in files {
                if count <= 4 && bytes <= 256 * 1024 * 1024 {
                    break;
                }
                if file != path && std::fs::remove_file(&file).is_ok() {
                    bytes = bytes.saturating_sub(size);
                    count -= 1;
                }
            }
            Ok(())
        })
        .await
        .map_err(|_| "Library cache writer stopped.".to_string())?
    }
    pub async fn ensure(
        self: &Arc<Self>,
        ns: &str,
        session: Option<Session>,
        force: bool,
    ) -> Result<Arc<AsyncMutex<Catalog>>, String> {
        let cat = self.catalog(ns).await;
        let (ready, stale) = {
            let c = cat.lock().await;
            (
                c.refreshed_at > 0,
                cache::now().saturating_sub(c.refreshed_at) > 86400,
            )
        };
        if let Some(session) = session {
            if force || !ready || stale {
                self.start_scan(ns, session);
            }
        }
        if ready {
            return Ok(cat);
        }
        loop {
            let (running, notify, error) = {
                let scans = self
                    .scans
                    .lock()
                    .map_err(|_| "Library index unavailable.")?;
                match scans.get(ns) {
                    Some(s) => (
                        s.progress.running,
                        s.notify.clone(),
                        s.progress.error.clone(),
                    ),
                    None => {
                        return Err(
                            "No cached library is available. Connect to Navidrome first.".into(),
                        )
                    }
                }
            };
            let notified = notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if cat.lock().await.refreshed_at > 0 {
                return Ok(cat);
            }
            if !running {
                return Err(error.unwrap_or_else(|| "Cannot build the local library index.".into()));
            }
            // A missed notify cannot leave a startup request waiting indefinitely.
            let _ = tokio::time::timeout(std::time::Duration::from_secs(1), notified).await;
        }
    }
    pub fn start_scan(self: &Arc<Self>, ns: &str, session: Session) {
        let notify = {
            let Ok(mut scans) = self.scans.lock() else {
                return;
            };
            if scans.get(ns).is_some_and(|s| s.progress.running) {
                return;
            }
            let notify = Arc::new(Notify::new());
            scans.insert(
                ns.into(),
                Scan {
                    progress: Progress {
                        running: true,
                        operation: "Rebuilding logical albums".into(),
                        ..Default::default()
                    },
                    notify: notify.clone(),
                },
            );
            notify
        };
        let service = self.clone();
        let ns = ns.to_string();
        tokio::spawn(async move {
            let result = service.scan(&ns, &session).await;
            if let Ok(mut scans) = service.scans.lock() {
                if let Some(s) = scans.get_mut(&ns) {
                    s.progress.running = false;
                    s.progress.finished_at = cache::now();
                    s.progress.error = result.err();
                }
            }
            notify.notify_waiters();
        });
    }
    async fn scan(&self, ns: &str, session: &Session) -> Result<(), String> {
        let mut albums = Vec::new();
        let mut ids = BTreeSet::new();
        for page in 0..2000 {
            let data = self
                .api
                .json_with(
                    session,
                    "getAlbumList2",
                    &vec![
                        ("type".into(), "alphabeticalByName".into()),
                        ("size".into(), "500".into()),
                        ("offset".into(), (page * 500).to_string()),
                    ],
                )
                .await?;
            let items = data
                .pointer("/albumList2/album")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let count = items.len();
            for album in items {
                if ids.insert(text(&album, "id")) {
                    albums.push(album);
                }
            }
            if count < 500 {
                break;
            }
            if page == 1999 {
                return Err("The library exceeds the supported local index size.".into());
            }
        }
        let data = self.api.json_with(session, "getArtists", &vec![]).await?;
        let artists = data
            .pointer("/artists/index")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .flat_map(|i| i["artist"].as_array().into_iter().flatten())
            .cloned()
            .collect();
        let total = albums.len();
        if let Ok(mut scans) = self.scans.lock() {
            if let Some(s) = scans.get_mut(ns) {
                s.progress.total = total;
            }
        }
        let fetched = stream::iter(albums.into_iter().map(|a| async move {
            let id = text(&a, "id");
            let data = self
                .api
                .json_with(session, "getAlbum", &vec![("id".into(), id)])
                .await?;
            let album = data
                .get("album")
                .filter(|a| a.is_object())
                .cloned()
                .ok_or("Server returned no album details.")?;
            if let Ok(mut scans) = self.scans.lock() {
                if let Some(s) = scans.get_mut(ns) {
                    s.progress.completed += 1;
                }
            }
            Ok::<_, String>(album)
        }))
        .buffer_unordered(4)
        .try_collect::<Vec<_>>()
        .await?;
        let mut raw = fetched;
        let cat = self.catalog(ns).await;
        let mut current = cat.lock().await;
        let mut next = current.clone();
        // Retain independently verified identities across server-only refreshes.
        for album in &mut raw {
            if let Some(old) = next.raw.iter().find(|a| text(a, "id") == text(album, "id")) {
                for key in [
                    "verifiedReleaseId",
                    "musicBrainzReleaseId",
                    "releaseGroupId",
                    "releaseType",
                ] {
                    if let Some(v) = old.get(key) {
                        if album.get(key).is_none() {
                            album[key] = v.clone();
                        }
                    }
                }
            }
        }
        next.raw = raw;
        next.artists = artists;
        let mut next = tokio::task::spawn_blocking(move || {
            next.reconcile();
            next
        })
        .await
        .map_err(|_| "Album reconciliation stopped.".to_string())?;
        next.refreshed_at = cache::now();
        self.persist(ns, &next).await?;
        *current = next;
        Ok(())
    }
    pub async fn status(&self, ns: &str) -> Value {
        let cat = self.catalog(ns).await;
        let cat = cat.lock().await;
        let mut value = json!({"cachedAvailable":cat.refreshed_at>0,"albumCount":cat.albums.len(),"sourceAlbumCount":cat.raw.len(),"trackCount":cat.albums.iter().filter_map(|a|a["songCount"].as_u64()).sum::<u64>(),"refreshedAt":cat.refreshed_at,"reviewCount":cat.ambiguous.len(),"canUndo":!cat.history.is_empty()});
        drop(cat);
        let scan = self
            .scans
            .lock()
            .ok()
            .and_then(|s| s.get(ns).map(|s| s.progress.clone()))
            .unwrap_or_default();
        let job = self
            .jobs
            .lock()
            .ok()
            .and_then(|s| s.get(ns).cloned())
            .unwrap_or_default();
        let automatic = self.settings.lock().map(|s| s.automatic).unwrap_or(true);
        let cache = self.providers.cache.clone();
        let stats = tokio::task::spawn_blocking(move || cache.stats())
            .await
            .unwrap_or_else(|_| json!({"bytes":0,"files":0,"limit":536870912}));
        value["scan"] = json!(scan);
        value["job"] = json!(job);
        value["automatic"] = json!(automatic);
        value["cache"] = stats;
        value
    }
    pub async fn call(
        self: &Arc<Self>,
        ns: &str,
        session: Option<Session>,
        endpoint: &str,
        params: &Params,
    ) -> Result<Value, String> {
        crate::navidrome::validate_call(endpoint, params)?;
        let local = matches!(
            endpoint,
            "getAlbumList2"
                | "getAlbum"
                | "getArtist"
                | "getArtists"
                | "search3"
                | "getSong"
                | "getStarred2"
                | "star"
                | "unstar"
        );
        if !local {
            return self.api.call(endpoint, params).await;
        }
        let cat = self.ensure(ns, session.clone(), false).await?;
        if matches!(endpoint, "star" | "unstar") {
            if session.is_none() {
                return Err("Reconnect to Navidrome to change favorites.".into());
            }
            let c = cat.lock().await;
            let mut translated = Vec::new();
            for (key, id) in params {
                if key == "albumId" {
                    let sources = c.sources(id);
                    if sources.is_empty() {
                        return Err("This album is no longer in the library.".into());
                    }
                    translated.extend(sources.into_iter().map(|s| (key.clone(), s)));
                } else {
                    translated.push((key.clone(), id.clone()));
                }
            }
            drop(c);
            let result = self.api.call(endpoint, &translated).await?;
            let mut c = cat.lock().await;
            for album in &mut c.raw {
                for (key, id) in &translated {
                    if key == "albumId" && text(album, "id") == *id {
                        if endpoint == "star" {
                            album["starred"] = json!(cache::now().to_string());
                        } else {
                            album.as_object_mut().unwrap().remove("starred");
                        }
                    }
                    if key == "id" {
                        if let Some(songs) = album["song"].as_array_mut() {
                            for song in songs {
                                if text(song, "id") == *id {
                                    if endpoint == "star" {
                                        song["starred"] = json!(cache::now().to_string());
                                    } else {
                                        song.as_object_mut().unwrap().remove("starred");
                                    }
                                }
                            }
                        }
                    }
                }
            }
            for artist in &mut c.artists {
                for (key, id) in &translated {
                    if key == "artistId" && text(artist, "id") == *id {
                        if endpoint == "star" {
                            artist["starred"] = json!(cache::now().to_string());
                        } else {
                            artist.as_object_mut().unwrap().remove("starred");
                        }
                    }
                }
            }
            c.reconcile();
            self.persist(ns, &c).await?;
            return Ok(result);
        }
        if endpoint == "getStarred2" {
            if let Some(session) = &session {
                if let Ok(favorites) = self.api.json_with(session, endpoint, params).await {
                    let mut c = cat.lock().await;
                    let favorite_ids = |kind: &str| {
                        favorites
                            .pointer(&format!("/starred2/{kind}"))
                            .and_then(Value::as_array)
                            .into_iter()
                            .flatten()
                            .map(|a| text(a, "id"))
                            .collect::<BTreeSet<_>>()
                    };
                    let album_ids = favorite_ids("album");
                    let track_ids = favorite_ids("song");
                    let artist_ids = favorite_ids("artist");
                    for a in &mut c.raw {
                        a.as_object_mut().unwrap().remove("starred");
                        if album_ids.contains(&text(a, "id")) {
                            a["starred"] = json!("saved");
                        }
                        if let Some(songs) = a["song"].as_array_mut() {
                            for s in songs {
                                s.as_object_mut().unwrap().remove("starred");
                                if track_ids.contains(&text(s, "id")) {
                                    s["starred"] = json!("saved");
                                }
                            }
                        }
                    }
                    for a in &mut c.artists {
                        a.as_object_mut().unwrap().remove("starred");
                        if artist_ids.contains(&text(a, "id")) {
                            a["starred"] = json!("saved");
                        }
                    }
                    c.reconcile();
                    self.persist(ns, &c).await?;
                }
            }
            let c = cat.lock().await;
            let albums = c
                .albums
                .iter()
                .filter(|a| a.get("starred").is_some())
                .collect::<Vec<_>>();
            let artists = c
                .artists
                .iter()
                .filter(|a| a.get("starred").is_some())
                .collect::<Vec<_>>();
            let mut songs = std::collections::BTreeMap::new();
            for a in &c.raw {
                for s in a["song"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|s| s.get("starred").is_some())
                {
                    songs.entry(text(s, "id")).or_insert(s);
                }
            }
            return Ok(
                json!({"starred2":{"album":albums,"artist":artists,"song":songs.into_values().collect::<Vec<_>>()}}),
            );
        }
        if endpoint == "getAlbumList2"
            && params
                .iter()
                .any(|(k, v)| k == "type" && ["recent", "frequent"].contains(&v.as_str()))
        {
            let mode = params
                .iter()
                .find(|(k, _)| k == "type")
                .map(|(_, v)| v.clone())
                .unwrap_or_default();
            if let Some(session) = &session {
                let mut all = Vec::new();
                let mut complete = false;
                let mut seen = BTreeSet::new();
                for page in 0..2000 {
                    let data = self
                        .api
                        .json_with(
                            session,
                            endpoint,
                            &vec![
                                ("type".into(), mode.clone()),
                                ("size".into(), "500".into()),
                                ("offset".into(), (page * 500).to_string()),
                            ],
                        )
                        .await;
                    let Ok(data) = data else { break };
                    let items = data
                        .pointer("/albumList2/album")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    let count = items.len();
                    for a in items {
                        let id = text(&a, "id");
                        if seen.insert(id.clone()) {
                            all.push(id);
                        }
                    }
                    if count < 500 {
                        complete = true;
                        break;
                    }
                }
                if complete {
                    let mut c = cat.lock().await;
                    c.ranks.insert(mode.clone(), all);
                    self.persist(ns, &c).await?;
                }
            }
            let c = cat.lock().await;
            let mut seen = BTreeSet::new();
            let albums = c
                .ranks
                .get(&mode)
                .into_iter()
                .flatten()
                .filter_map(|id| c.album(id))
                .filter(|a| seen.insert(text(a, "id")))
                .collect::<Vec<_>>();
            let param = |k: &str, default: usize| {
                params
                    .iter()
                    .find(|(key, _)| key == k)
                    .and_then(|(_, v)| v.parse::<usize>().ok())
                    .unwrap_or(default)
            };
            return Ok(
                json!({"albumList2":{"album":albums.into_iter().skip(param("offset",0)).take(param("size",60).min(500)).collect::<Vec<_>>()}}),
            );
        }
        let value = cat.lock().await.call(endpoint, params);
        value.ok_or_else(|| {
            "This item is not in the cached library. Refresh the library while connected.".into()
        })
    }
    pub async fn review(&self, ns: &str) -> Value {
        let cat = self.catalog(ns).await;
        let c = cat.lock().await;
        json!({"matches":c.ambiguous,"albums":c.albums.iter().map(|a|{let mut a=a.clone();a.as_object_mut().unwrap().remove("song");a}).collect::<Vec<_>>(),"canUndo":!c.history.is_empty()})
    }
    pub async fn override_action(
        &self,
        ns: &str,
        action: &str,
        ids: Vec<String>,
    ) -> Result<(), String> {
        let cat = self.catalog(ns).await;
        let mut c = cat.lock().await;
        let mut next = c.clone();
        next.override_action(action, ids)?;
        self.persist(ns, &next).await?;
        *c = next;
        Ok(())
    }
    pub fn configure(
        &self,
        automatic: Option<bool>,
        key: Option<&str>,
        offset: Option<f64>,
    ) -> Result<(), String> {
        let mut settings = self
            .settings
            .lock()
            .map_err(|_| "Cannot update library settings.")?;
        let mut next = settings.clone();
        if let Some(v) = automatic {
            next.automatic = v;
        }
        if let (Some(key), Some(offset)) = (key, offset) {
            if key.len() != 32
                || !key.chars().all(|c| c.is_ascii_hexdigit())
                || !offset.is_finite()
                || offset.abs() > 30.0
            {
                return Err("Choose a lyrics offset between -30 and +30 seconds.".into());
            }
            if next.offsets.len() >= 20000 && !next.offsets.contains_key(key) {
                return Err("The lyrics offset limit has been reached.".into());
            }
            next.offsets.insert(key.into(), offset);
        }
        atomic_json(
            &self.root.join("library-settings.json"),
            &next,
            2 * 1024 * 1024,
        )?;
        *settings = next;
        Ok(())
    }
    pub async fn artist(
        &self,
        ns: &str,
        id: &str,
        keys: &Keys,
        refresh: bool,
    ) -> Result<Value, String> {
        let cat = self.catalog(ns).await;
        let mut artist = cat
            .lock()
            .await
            .artists
            .iter()
            .find(|a| text(a, "id") == id)
            .cloned()
            .ok_or("Artist not found in the local library.")?;
        let key = format!("artist:{ns}:{id}");
        if !refresh {
            if let Some(e) = self.providers.cache.get("metadata", &key) {
                if (e.expires_at > cache::now()
                    && ["background", "portrait", "banner", "logo"]
                        .iter()
                        .all(|k| {
                            e.value
                                .get(*k)
                                .and_then(Value::as_str)
                                .is_none_or(|p| std::path::Path::new(p).is_file())
                        }))
                    || !self.automatic()
                {
                    return Ok(e.value);
                }
            } else if !self.automatic() {
                return Ok(json!({"state":"disabled","sources":[]}));
            }
        }
        // Some servers expose MusicBrainz IDs only on getArtist, not getArtists.
        // Consult the existing authenticated client before performing public text search.
        if refresh
            || (text(&artist, "musicBrainzId").is_empty()
                && text(&artist, "musicBrainzArtistId").is_empty())
        {
            if let Ok(session) = self.api.current().await {
                if session.namespace() == ns {
                    if let Ok(data) = self
                        .api
                        .json_with(&session, "getArtist", &vec![("id".into(), id.into())])
                        .await
                    {
                        if let Some(details) = data.get("artist").and_then(Value::as_object) {
                            for (key, value) in details {
                                if !["album", "albumCount"].contains(&key.as_str()) {
                                    artist[key] = value.clone();
                                }
                            }
                        }
                        let mut c = cat.lock().await;
                        if let Some(saved) = c.artists.iter_mut().find(|a| text(a, "id") == id) {
                            *saved = artist.clone();
                        }
                        self.persist(ns, &c).await?;
                    }
                }
            }
        }
        let data = self.providers.artist(&artist, keys, refresh).await?;
        self.providers.cache.put(
            "metadata",
            &key,
            &cache::Entry {
                value: data.clone(),
                fetched_at: cache::now(),
                expires_at: cache::now() + 14 * 86400,
                provider: "Artist providers".into(),
                source: "".into(),
            },
        )?;
        Ok(data)
    }
    pub async fn album(&self, ns: &str, id: &str, refresh: bool) -> Result<Value, String> {
        let cat = self.catalog(ns).await;
        let album = cat
            .lock()
            .await
            .album(id)
            .ok_or("Album not found in the local library.")?;
        let key = format!("album:{ns}:{}", text(&album, "id"));
        if !refresh {
            if let Some(e) = self.providers.cache.get("metadata", &key) {
                if e.expires_at > cache::now() || !self.automatic() {
                    return Ok(e.value);
                }
            } else if !self.automatic() {
                return Ok(json!({"state":"disabled","sources":[]}));
            }
        }
        let data = self.providers.album(&album, refresh).await?;
        if let Some(release) = data["verifiedReleaseId"].as_str() {
            let mut c = cat.lock().await;
            let sources = c.sources(id);
            for a in &mut c.raw {
                if sources.contains(&text(a, "id")) {
                    a["musicBrainzReleaseId"] = json!(release);
                    a["verifiedReleaseId"] = json!(release);
                    a["releaseType"] = data
                        .pointer("/release/release-group/primary-type")
                        .cloned()
                        .unwrap_or(Value::Null);
                    a["releaseGroupId"] = data
                        .pointer("/release/release-group/id")
                        .cloned()
                        .unwrap_or(Value::Null);
                }
            }
            c.reconcile();
            c.refreshed_at = cache::now().max(c.refreshed_at + 1);
            self.persist(ns, &c).await?;
        }
        self.providers.cache.put(
            "metadata",
            &key,
            &cache::Entry {
                value: data.clone(),
                fetched_at: cache::now(),
                expires_at: cache::now() + 30 * 86400,
                provider: "MusicBrainz".into(),
                source: "https://musicbrainz.org".into(),
            },
        )?;
        Ok(data)
    }
    fn automatic(&self) -> bool {
        self.settings.lock().map(|s| s.automatic).unwrap_or(false)
    }
    pub async fn lyrics(
        &self,
        ns: &str,
        id: &str,
        duration: f64,
        refresh: bool,
    ) -> Result<Value, String> {
        if !duration.is_finite() || !(1.0..=3600.0).contains(&duration) {
            return Err("Actual track duration is required for lyrics matching.".into());
        }
        let cat = self.catalog(ns).await;
        let song = cat
            .lock()
            .await
            .song(id)
            .ok_or("Track not found in the local library.")?;
        let key = super::lyrics::recording_key(&song, duration);
        let mut data = if self.automatic() || refresh {
            self.providers.lyrics(&song, duration, refresh).await?
        } else {
            self.providers
                .cache
                .get("lyrics", &key)
                .map(|e| e.value)
                .unwrap_or_else(
                    || json!({"recordingKey":key,"state":"disabled","lines":[],"plain":""}),
                )
        };
        let offset = self
            .settings
            .lock()
            .map(|s| s.offsets.get(&key).copied().unwrap_or(0.0))
            .unwrap_or(0.0);
        data["offset"] = json!(offset);
        Ok(data)
    }
    pub async fn refresh(self: &Arc<Self>, ns: &str, kind: &str, keys: Keys) -> Result<(), String> {
        if !["artists", "albums", "lyrics"].contains(&kind) {
            return Err("Unsupported refresh category.".into());
        }
        let cat = self.catalog(ns).await;
        let c = cat.lock().await;
        let ids: Vec<(String, f64)> = match kind {
            "artists" => c.artists.iter().map(|a| (text(a, "id"), 0.0)).collect(),
            "albums" => c.albums.iter().map(|a| (text(a, "id"), 0.0)).collect(),
            _ => {
                let mut seen = BTreeSet::new();
                c.albums
                    .iter()
                    .flat_map(|a| a["song"].as_array().into_iter().flatten())
                    .filter(|s| seen.insert(text(s, "id")))
                    .map(|s| (text(s, "id"), s["duration"].as_f64().unwrap_or(0.0)))
                    .collect()
            }
        };
        drop(c);
        let generation = {
            let mut jobs = self
                .jobs
                .lock()
                .map_err(|_| "Cannot start metadata refresh.")?;
            if jobs.get(ns).is_some_and(|j| j.running) {
                return Err("A metadata refresh is already running. Cancel it first.".into());
            }
            let generation = jobs.get(ns).map(|j| j.generation + 1).unwrap_or(1);
            jobs.insert(
                ns.into(),
                Progress {
                    running: true,
                    operation: format!("Refreshing {kind}"),
                    total: ids.len(),
                    generation,
                    ..Default::default()
                },
            );
            generation
        };
        let service = self.clone();
        let ns = ns.to_string();
        let kind = kind.to_string();
        tokio::spawn(async move {
            for (id, duration) in ids {
                if !service
                    .jobs
                    .lock()
                    .map(|j| {
                        j.get(&ns)
                            .is_some_and(|j| j.running && j.generation == generation)
                    })
                    .unwrap_or(false)
                {
                    return;
                }
                let result = match kind.as_str() {
                    "artists" => service.artist(&ns, &id, &keys, true).await,
                    "albums" => service.album(&ns, &id, true).await,
                    _ => service.lyrics(&ns, &id, duration, true).await,
                };
                if let Ok(mut jobs) = service.jobs.lock() {
                    if let Some(j) = jobs.get_mut(&ns) {
                        if j.generation != generation || !j.running {
                            return;
                        }
                        j.completed += 1;
                        if let Err(error) = result {
                            j.error = Some(error);
                        }
                    }
                }
            }
            if let Ok(mut jobs) = service.jobs.lock() {
                if let Some(j) = jobs.get_mut(&ns) {
                    if j.generation == generation {
                        j.running = false;
                        j.finished_at = cache::now();
                    }
                }
            }
        });
        Ok(())
    }
    pub fn cancel(&self, ns: &str) {
        if let Ok(mut jobs) = self.jobs.lock() {
            if let Some(j) = jobs.get_mut(ns) {
                j.running = false;
                j.generation += 1;
                j.operation = "Refresh cancelled".into();
            }
        }
    }
}
