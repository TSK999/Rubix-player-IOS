use super::{
    albums::{copy_verified_identity, source_fingerprint, text, Catalog},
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
use tokio::sync::Mutex as AsyncMutex;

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
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReceipt {
    pub fresh: bool,
    pub sync_revision: u64,
    pub albums: usize,
    pub source_albums: usize,
    pub tracks: u64,
    pub completed_at: u64,
}
fn preserve_favorites(old: &Catalog, next: &mut Catalog) {
    fn flag(old: &Value, new: &mut Value) {
        if let Some(v) = old.get("starred") {
            new["starred"] = v.clone();
        } else {
            new.as_object_mut().unwrap().remove("starred");
        }
    }
    for album in &mut next.raw {
        if let Some(before) = old.raw.iter().find(|a| text(a, "id") == text(album, "id")) {
            flag(before, album);
        }
        if let Some(songs) = album["song"].as_array_mut() {
            for song in songs {
                if let Some(before) = old.song(&text(song, "id")) {
                    flag(&before, song);
                }
            }
        }
    }
    for artist in &mut next.artists {
        if let Some(before) = old
            .artists
            .iter()
            .find(|a| text(a, "id") == text(artist, "id"))
        {
            flag(before, artist);
        }
    }
}
struct Scan {
    progress: Progress,
    result: tokio::sync::watch::Receiver<Option<Result<SyncReceipt, String>>>,
    manual: bool,
    clear_cache: bool,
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
        let ready = cat.lock().await.refreshed_at > 0;
        if force {
            self.synchronize(
                ns,
                session.ok_or("Reconnect to Navidrome before synchronizing.")?,
                false,
            )
            .await?;
        } else if let Some(session) = session {
            let first_this_launch = self
                .scans
                .lock()
                .map_err(|_| "Library index unavailable.")?
                .get(ns)
                .is_none();
            if !ready || first_this_launch {
                let (ticket, _) = self.request_scan(ns, session, false, false);
                // Hydrate cached data immediately, but always check the server once
                // per launch. Initial empty libraries wait for real server data.
                if !ready {
                    Self::wait_for_scan(ticket).await?;
                }
            }
        } else if !ready {
            return Err("No cached library is available. Connect to Navidrome first.".into());
        }
        Ok(cat)
    }
    async fn wait_for_scan(
        mut ticket: tokio::sync::watch::Receiver<Option<Result<SyncReceipt, String>>>,
    ) -> Result<SyncReceipt, String> {
        loop {
            let result = ticket.borrow().clone();
            if let Some(result) = result {
                return result;
            }
            ticket
                .changed()
                .await
                .map_err(|_| "Library synchronization stopped. Retry refresh.".to_string())?;
        }
    }
    pub fn start_scan(self: &Arc<Self>, ns: &str, session: Session) {
        self.request_scan(ns, session, false, false);
    }
    pub async fn synchronize(
        self: &Arc<Self>,
        ns: &str,
        session: Session,
        clear_cache: bool,
    ) -> Result<SyncReceipt, String> {
        loop {
            let (ticket, satisfies_request) =
                self.request_scan(ns, session.clone(), true, clear_cache);
            let result = Self::wait_for_scan(ticket).await;
            if satisfies_request {
                return result;
            }
            // An automatic scan that started before Refresh is allowed to finish;
            // the explicit request then starts a fresh operation of its own.
        }
    }
    fn request_scan(
        self: &Arc<Self>,
        ns: &str,
        session: Session,
        manual: bool,
        clear_cache: bool,
    ) -> (
        tokio::sync::watch::Receiver<Option<Result<SyncReceipt, String>>>,
        bool,
    ) {
        let mut scans = self.scans.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(scan) = scans.get(ns).filter(|s| s.progress.running) {
            return (
                scan.result.clone(),
                (!manual || scan.manual) && (!clear_cache || scan.clear_cache),
            );
        }
        let generation = scans
            .get(ns)
            .map(|s| s.progress.generation + 1)
            .unwrap_or(1);
        let (send, receive) = tokio::sync::watch::channel(None);
        scans.insert(
            ns.into(),
            Scan {
                progress: Progress {
                    running: true,
                    generation,
                    operation: if clear_cache {
                        "Clearing library cache"
                    } else {
                        "Synchronizing library"
                    }
                    .into(),
                    ..Default::default()
                },
                result: receive.clone(),
                manual,
                clear_cache,
            },
        );
        drop(scans);
        let service = self.clone();
        let ns = ns.to_string();
        tokio::spawn(async move {
            let result = async {
                if clear_cache {
                    service.api.clear_cache().await?;
                } else {
                    service.api.invalidate_cache().await;
                }
                service.scan(&ns, &session).await
            }
            .await;
            if let Ok(mut scans) = service.scans.lock() {
                if let Some(scan) = scans
                    .get_mut(&ns)
                    .filter(|s| s.progress.generation == generation)
                {
                    scan.progress.running = false;
                    scan.progress.finished_at = cache::now();
                    scan.progress.error = result.as_ref().err().cloned();
                    scan.progress.operation = if result.is_ok() {
                        "Library synchronized"
                    } else {
                        "Library synchronization failed"
                    }
                    .into();
                }
            }
            crate::diagnostics::event(
                "sync-finished",
                json!({"operation":generation,"success":result.is_ok(),"error":result.as_ref().err()}),
            );
            send.send_replace(Some(result));
        });
        (receive, true)
    }
    async fn album_pages(&self, session: &Session, kind: &str) -> Result<Vec<Value>, String> {
        let mut albums = Vec::new();
        let mut ids = BTreeSet::new();
        let mut offset = 0usize;
        let mut bytes = 0usize;
        loop {
            let data = self
                .api
                .json_with(
                    session,
                    "getAlbumList2",
                    &vec![
                        ("type".into(), kind.into()),
                        ("size".into(), "500".into()),
                        ("offset".into(), offset.to_string()),
                    ],
                )
                .await?;
            let list = data.get("albumList2").and_then(Value::as_object).ok_or(
                "Navidrome returned no album-list container. The previous index was retained.",
            )?;
            let items = match list.get("album") {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::Array(items)) => items.clone(),
                _ => return Err(
                    "Navidrome returned an invalid album list. The previous index was retained."
                        .into(),
                ),
            };
            let count = items.len();
            crate::diagnostics::event(
                "album-page",
                json!({"endpoint":"getAlbumList2","ordering":kind,"offset":offset,"size":500,"received":count,"cache":"bypass"}),
            );
            if count == 0 {
                break;
            }
            let before = albums.len();
            for album in items {
                let id = text(&album, "id");
                if id.is_empty() {
                    return Err("Navidrome returned an album without an ID. The previous index was retained.".into());
                }
                bytes += serde_json::to_vec(&album)
                    .map_err(|_| "Cannot read album metadata.")?
                    .len();
                if bytes > 128 * 1024 * 1024 {
                    return Err("Album list exceeds the 128 MiB index limit. The previous index was retained.".into());
                }
                if ids.insert(id) {
                    albums.push(album);
                }
            }
            if before == albums.len() {
                return Err(format!("Navidrome did not advance album pagination at offset {offset}. The previous index was retained."));
            }
            // Use the actual received count. A server may return a shorter page
            // than requested; only an empty page proves that enumeration ended.
            offset = offset
                .checked_add(count)
                .ok_or("Album pagination offset overflow.")?;
        }
        Ok(albums)
    }
    async fn scan(&self, ns: &str, session: &Session) -> Result<SyncReceipt, String> {
        let cat = self.catalog(ns).await;
        let favorite_version = cat.lock().await.favorite_revision;
        let albums = self.album_pages(session, "newest").await?;
        let order = albums.iter().map(|a| text(a, "id")).collect::<Vec<_>>();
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
                s.progress.operation = "Fetching album details".into();
            }
        }
        let fetched = stream::iter(albums.into_iter().map(|summary| async move {
            let id = text(&summary, "id");
            let data = self
                .api
                .json_with(session, "getAlbum", &vec![("id".into(), id.clone())])
                .await?;
            let details = data
                .get("album")
                .and_then(Value::as_object)
                .ok_or("Navidrome returned no album details. The previous index was retained.")?;
            if text(&data["album"], "id") != id {
                return Err(
                    "Navidrome returned a mismatched album ID. The previous index was retained."
                        .to_string(),
                );
            }
            // Preserve list-only fields such as created/coverArt; details enrich
            // rather than replace the server's album-list record.
            let mut album = summary;
            for (key, value) in details {
                album[key] = value.clone();
            }
            if text(&album, "coverArt").is_empty() {
                if let Some(cover) = album["song"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|s| text(s, "coverArt"))
                    .find(|s| !s.is_empty())
                {
                    album["coverArt"] = json!(cover);
                }
            }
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
        if self.api.current().await?.namespace() != ns {
            return Err("The active connection changed during synchronization.".into());
        }
        let mut current = cat.lock().await;
        let mut next = current.clone();
        let mut raw = fetched;
        for album in &mut raw {
            if let Some(old) = next.raw.iter().find(|a| text(a, "id") == text(album, "id")) {
                copy_verified_identity(old, album);
            }
        }
        next.raw = raw;
        next.artists = artists;
        next.ranks.insert("newest".into(), order);
        if current.favorite_revision != favorite_version {
            preserve_favorites(&current, &mut next);
        }
        let mut next = tokio::task::spawn_blocking(move || {
            next.reconcile();
            next
        })
        .await
        .map_err(|_| "Album reconciliation stopped.".to_string())?;
        next.refreshed_at = cache::now();
        next.sync_revision = current
            .sync_revision
            .checked_add(1)
            .ok_or("Library revision overflow.")?;
        let receipt = SyncReceipt {
            fresh: true,
            sync_revision: next.sync_revision,
            albums: next.albums.len(),
            source_albums: next.raw.len(),
            tracks: next
                .albums
                .iter()
                .filter_map(|a| a["songCount"].as_u64())
                .sum(),
            completed_at: next.refreshed_at,
        };
        self.persist(ns, &next).await?;
        crate::diagnostics::event(
            "catalog-committed",
            json!({"sourceAlbums":receipt.source_albums,"logicalAlbums":receipt.albums,"tracks":receipt.tracks,"revision":receipt.sync_revision}),
        );
        *current = next;
        Ok(receipt)
    }
    pub async fn status(&self, ns: &str) -> Value {
        let cat = self.catalog(ns).await;
        let cat = cat.lock().await;
        let mut value = json!({"cachedAvailable":cat.refreshed_at>0,"albumCount":cat.albums.len(),"sourceAlbumCount":cat.raw.len(),"trackCount":cat.albums.iter().filter_map(|a|a["songCount"].as_u64()).sum::<u64>(),"refreshedAt":cat.refreshed_at,"syncRevision":cat.sync_revision,"reviewCount":cat.ambiguous.len(),"canUndo":!cat.history.is_empty()});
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
            c.favorite_revision += 1;
            c.reconcile();
            self.persist(ns, &c).await?;
            return Ok(result);
        }
        if endpoint == "getStarred2" {
            let favorite_revision = cat.lock().await.favorite_revision;
            if let Some(session) = &session {
                if let Ok(favorites) = self.api.json_with(session, endpoint, params).await {
                    let mut c = cat.lock().await;
                    if c.favorite_revision == favorite_revision {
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
                let all = self
                    .album_pages(session, &mode)
                    .await?
                    .iter()
                    .map(|a| text(a, "id"))
                    .collect();
                let mut c = cat.lock().await;
                c.ranks.insert(mode.clone(), all);
                self.persist(ns, &c).await?;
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
        if endpoint == "search3" {
            if let Some(session) = &session {
                let mut data = self.api.json_with(session, endpoint, params).await?;
                let result = data
                    .get_mut("searchResult3")
                    .and_then(Value::as_object_mut)
                    .ok_or("Navidrome returned no search results.")?;
                let c = cat.lock().await;
                let mut seen = BTreeSet::new();
                if let Some(albums) = result.get_mut("album").and_then(Value::as_array_mut) {
                    *albums = albums
                        .iter()
                        .map(|a| c.album(&text(a, "id")).unwrap_or_else(|| a.clone()))
                        .filter(|a| seen.insert(text(a, "id")))
                        .collect();
                }
                return Ok(data);
            }
        }
        // An album found by a live search may be newer than an in-flight full index.
        if matches!(endpoint, "getAlbum" | "getSong" | "getArtist") {
            let id = params
                .iter()
                .find(|(k, _)| k == "id")
                .map(|(_, v)| v.as_str())
                .unwrap_or("");
            let missing = {
                let c = cat.lock().await;
                match endpoint {
                    "getSong" => c.song(id).is_none(),
                    "getArtist" => c.artist(id).is_none(),
                    _ => c.album(id).is_none(),
                }
            };
            if missing {
                if let Some(session) = &session {
                    return self.api.json_with(session, endpoint, params).await;
                }
            }
        }
        let c = cat.lock().await;
        let value = c.call(endpoint, params);
        crate::diagnostics::event(
            "catalog-read",
            json!({"endpoint":endpoint,"cache":"hit","revision":c.sync_revision,"recentlyAdded":if endpoint=="getAlbumList2" && params.iter().any(|(k,v)|k=="type" && v=="newest"){value.as_ref().and_then(|v|v.pointer("/albumList2/album")).and_then(Value::as_array).map(Vec::len)}else{None}}),
        );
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
        let key = format!("artist:{ns}:{id}:{}", cache::hash(&text(&artist, "name")));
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
        let key = format!(
            "album:{ns}:{}:{}",
            text(&album, "id"),
            source_fingerprint(&album)
        );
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
                    if let Some(artist) = data["albumArtist"].as_str().filter(|s| !s.is_empty()) {
                        a["enrichedAlbumArtist"] = json!(artist);
                    }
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
