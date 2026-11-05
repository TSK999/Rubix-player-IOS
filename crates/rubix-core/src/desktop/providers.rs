//! Public metadata only. Credentials for Navidrome never reach these providers.
use super::{
    albums::{self, text},
    cache::{self, DiskCache, Entry},
    lyrics,
};
use futures_util::{future::BoxFuture, FutureExt, StreamExt};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    time::{Duration, Instant},
};
use tokio::sync::{Mutex as AsyncMutex, Semaphore};
use url::Url;

pub struct Reply {
    pub status: u16,
    pub retry_after: u64,
    pub body: Vec<u8>,
}
pub trait Transport: Send + Sync {
    fn get(&self, url: Url) -> BoxFuture<'_, Result<Reply, String>>;
}
struct Http(reqwest::Client);
impl Transport for Http {
    fn get(&self, url: Url) -> BoxFuture<'_, Result<Reply, String>> {
        async move {
            let response = self
                .0
                .get(url)
                .send()
                .await
                .map_err(|_| "Metadata provider is unreachable.".to_string())?;
            let status = response.status().as_u16();
            let retry_after = response
                .headers()
                .get("retry-after")
                .and_then(|h| h.to_str().ok())
                .and_then(|h| h.parse().ok())
                .unwrap_or(2);
            if response.content_length().unwrap_or(0) > 8 * 1024 * 1024 {
                return Err("Provider response is too large.".into());
            }
            let mut body = Vec::new();
            let mut stream = response.bytes_stream();
            while let Some(chunk) = stream.next().await {
                let chunk = chunk.map_err(|_| "Provider response was interrupted.".to_string())?;
                if body.len() + chunk.len() > 8 * 1024 * 1024 {
                    return Err("Provider response is too large.".into());
                }
                body.extend_from_slice(&chunk);
            }
            Ok(Reply {
                status,
                retry_after,
                body,
            })
        }
        .boxed()
    }
}
#[derive(Clone, Default)]
pub struct Keys {
    pub audiodb: Option<String>,
    pub fanart: Option<String>,
}
impl Drop for Keys {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        if let Some(v) = &mut self.audiodb {
            v.zeroize();
        }
        if let Some(v) = &mut self.fanart {
            v.zeroize();
        }
    }
}
pub struct Providers {
    pub cache: Arc<DiskCache>,
    transport: Arc<dyn Transport>,
    capacity: Semaphore,
    flights: Mutex<HashMap<String, Weak<AsyncMutex<()>>>>,
    rate: AsyncMutex<HashMap<String, Instant>>,
    delays: bool,
}
impl Providers {
    pub fn new(root: std::path::PathBuf) -> Result<Arc<Self>, String> {
        let client = reqwest::Client::builder()
            .user_agent("RubixPlayer/0.4.0 (+https://github.com/TSK999)")
            .timeout(Duration::from_secs(12))
            .connect_timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cannot initialize metadata networking.".to_string())?;
        Ok(Self::with_transport(root, Arc::new(Http(client)), true))
    }
    pub fn with_transport(
        root: std::path::PathBuf,
        transport: Arc<dyn Transport>,
        delays: bool,
    ) -> Arc<Self> {
        Arc::new(Self {
            cache: Arc::new(DiskCache::new(root)),
            transport,
            capacity: Semaphore::new(4),
            flights: Mutex::new(HashMap::new()),
            rate: AsyncMutex::new(HashMap::new()),
            delays,
        })
    }
    fn flight(&self, key: &str) -> Result<Arc<AsyncMutex<()>>, String> {
        let mut f = self
            .flights
            .lock()
            .map_err(|_| "Metadata service unavailable.")?;
        f.retain(|_, v| v.strong_count() > 0);
        if let Some(lock) = f.get(key).and_then(|l| l.upgrade()) {
            Ok(lock)
        } else {
            let lock = Arc::new(AsyncMutex::new(()));
            f.insert(key.to_string(), Arc::downgrade(&lock));
            Ok(lock)
        }
    }
    async fn slot(&self, host: &str) -> Result<(), String> {
        let mut rates = self.rate.lock().await;
        let now = Instant::now();
        let next = rates.get(host).copied().unwrap_or(now);
        if next > now + Duration::from_secs(15) {
            return Err("Provider is rate limited. Cached data remains available.".into());
        }
        let delay = if host == "musicbrainz.org" {
            1100
        } else if host == "www.theaudiodb.com" {
            2100
        } else {
            350
        };
        rates.insert(
            host.to_string(),
            std::cmp::max(next, now) + Duration::from_millis(if self.delays { delay } else { 0 }),
        );
        drop(rates);
        if self.delays && next > now {
            tokio::time::sleep(next - now).await;
        }
        Ok(())
    }
    pub async fn fetch(
        &self,
        provider: &str,
        url: Url,
        key: &str,
        ttl: u64,
        refresh: bool,
    ) -> Result<Entry, String> {
        let kind = if provider == "LRCLIB" {
            "lyrics"
        } else {
            "metadata"
        };
        let cached = self.cache.get(kind, key);
        if !refresh {
            if let Some(e) = &cached {
                if e.expires_at > cache::now() {
                    return Ok(e.clone());
                }
            }
        }
        let flight = self.flight(key)?;
        let before = cache::now();
        let _flight = flight.lock().await;
        if let Some(e) = self.cache.get(kind, key) {
            if e.expires_at > cache::now() && (!refresh || e.fetched_at >= before) {
                return Ok(e);
            }
        }
        let _permit = self
            .capacity
            .acquire()
            .await
            .map_err(|_| "Metadata service stopped.")?;
        let host = url.host_str().unwrap_or("").to_string();
        let mut error = "Metadata is unavailable.".to_string();
        for attempt in 0..3 {
            if let Err(e) = self.slot(&host).await {
                error = e;
                break;
            }
            match self.transport.get(url.clone()).await {
                Ok(r) if r.status == 200 => {
                    if r.body.len() > 4 * 1024 * 1024 {
                        error = "Metadata response exceeds its limit.".into();
                        break;
                    }
                    match serde_json::from_slice::<Value>(&r.body) {
                        Ok(value) => {
                            let mut public = url.clone();
                            public.set_query(None);
                            // TheAudioDB keys are in the path; only store the provider's public home.
                            let source = if provider == "TheAudioDB" {
                                "https://www.theaudiodb.com".to_string()
                            } else {
                                public.to_string()
                            };
                            let entry = Entry {
                                value,
                                fetched_at: cache::now(),
                                expires_at: cache::now() + ttl,
                                provider: provider.into(),
                                source,
                            };
                            self.cache.put(kind, key, &entry)?;
                            return Ok(entry);
                        }
                        Err(_) => {
                            error = "Provider returned invalid JSON.".into();
                            break;
                        }
                    }
                }
                Ok(r) if r.status == 404 => {
                    let entry = Entry {
                        value: Value::Null,
                        fetched_at: cache::now(),
                        expires_at: cache::now() + 3600,
                        provider: provider.into(),
                        source: format!("https://{host}"),
                    };
                    self.cache.put(kind, key, &entry)?;
                    return Ok(entry);
                }
                Ok(r) if r.status == 429 || r.status == 503 => {
                    let delay = r.retry_after.clamp(1, 120);
                    self.rate.lock().await.insert(
                        host.clone(),
                        Instant::now() + Duration::from_secs(if self.delays { delay } else { 0 }),
                    );
                    error = "Provider is rate limited. Cached data remains available.".into();
                    if delay > 4 {
                        break;
                    }
                }
                Ok(r) if r.status >= 500 => {
                    error = "Metadata provider is temporarily unavailable.".into();
                }
                Ok(_) => {
                    error = "Provider rejected the metadata request. Check its API key.".into();
                    break;
                }
                Err(e) => error = e,
            }
            if attempt < 2 && self.delays {
                tokio::time::sleep(Duration::from_millis(350 * (1 << attempt))).await;
            }
        }
        cached.ok_or(error)
    }
    async fn mb(
        &self,
        path: &str,
        params: &[(&str, &str)],
        refresh: bool,
    ) -> Result<Entry, String> {
        let mut url = Url::parse(&format!("https://musicbrainz.org/ws/2/{path}"))
            .map_err(|_| "Invalid MusicBrainz identifier.".to_string())?;
        url.query_pairs_mut()
            .append_pair("fmt", "json")
            .extend_pairs(params.iter().copied());
        let key = format!("mb:{path}:{params:?}");
        self.fetch("MusicBrainz", url, &key, 30 * 86400, refresh)
            .await
    }
    pub async fn artist(
        &self,
        artist: &Value,
        keys: &Keys,
        refresh: bool,
    ) -> Result<Value, String> {
        let name = text(artist, "name");
        let id = ["musicBrainzId", "musicBrainzArtistId"]
            .iter()
            .find_map(|k| albums::mbid(&text(artist, k)));
        let mut result = json!({"name":name,"sources":[],"state":"unavailable"});
        let mut sources = Vec::new();
        let mut errors = Vec::new();
        let selected = if let Some(id) = id {
            Some(id)
        } else {
            let escaped = name.replace('\\', "\\\\").replace('"', "\\\"");
            let query = format!("artist:\"{escaped}\"");
            match self
                .mb("artist", &[("query", &query), ("limit", "10")], refresh)
                .await
            {
                Ok(found) => {
                    let candidates = found
                        .value
                        .get("artists")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    let matches: Vec<_> = candidates
                        .iter()
                        .filter(|a| artist_matches(&name, a))
                        .collect();
                    if matches.len() == 1 {
                        albums::mbid(&text(matches[0], "id"))
                    } else {
                        result["candidates"] = json!(candidates);
                        None
                    }
                }
                Err(e) => {
                    errors.push(e);
                    None
                }
            }
        };
        if let Some(id) = selected {
            result["musicBrainzId"] = json!(id);
            match self
                .mb(
                    &format!("artist/{id}"),
                    &[("inc", "aliases+genres+tags+url-rels+artist-rels")],
                    refresh,
                )
                .await
            {
                Ok(data) if !data.value.is_null() && artist_matches(&name, &data.value) => {
                    result["musicBrainz"] = data.value.clone();
                    result["state"] = json!("matched");
                    result["confidence"] = json!("high");
                    sources.push(attribution(&data));
                    let adbkey = keys.audiodb.as_deref().unwrap_or("123");
                    let url = Url::parse_with_params(
                        &format!("https://www.theaudiodb.com/api/v1/json/{adbkey}/artist-mb.php"),
                        &[("i", id.as_str())],
                    )
                    .map_err(|_| "Invalid artist identifier.".to_string())?;
                    match self
                        .fetch("TheAudioDB", url, &format!("adb:{id}"), 14 * 86400, refresh)
                        .await
                    {
                        Ok(data) => {
                            if let Some(artist) = data
                                .value
                                .get("artists")
                                .and_then(Value::as_array)
                                .and_then(|a| {
                                    a.iter().find(|a| {
                                        text(a, "strMusicBrainzID").eq_ignore_ascii_case(&id)
                                    })
                                })
                            {
                                result["biography"] = json!(text(artist, "strBiographyEN"));
                                result["biographyProvider"] = json!("TheAudioDB");
                                for (out, fields) in [
                                    (
                                        "background",
                                        vec![
                                            "strArtistFanart",
                                            "strArtistFanart2",
                                            "strArtistFanart3",
                                        ],
                                    ),
                                    ("portrait", vec!["strArtistThumb"]),
                                    ("banner", vec!["strArtistBanner"]),
                                    ("logo", vec!["strArtistLogo"]),
                                ] {
                                    if let Some(url) = fields
                                        .iter()
                                        .map(|f| text(artist, f))
                                        .find(|s| !s.is_empty())
                                    {
                                        if let Ok(path) = self.artwork(&url, refresh).await {
                                            result[out] = json!(path);
                                        }
                                    }
                                }
                                sources.push(attribution(&data));
                            }
                        }
                        Err(e) => errors.push(e),
                    }
                    if let Some(key) = &keys.fanart {
                        let url = Url::parse_with_params(
                            &format!("https://webservice.fanart.tv/v3/music/{id}"),
                            &[("api_key", key)],
                        )
                        .map_err(|_| "Invalid artist identifier.".to_string())?;
                        match self
                            .fetch(
                                "Fanart.tv",
                                url,
                                &format!("fanart:{id}"),
                                14 * 86400,
                                refresh,
                            )
                            .await
                        {
                            Ok(data) => {
                                for (out, field) in [
                                    ("background", "artistbackground"),
                                    ("banner", "musicbanner"),
                                    ("logo", "hdmusiclogo"),
                                ] {
                                    if result.get(out).is_none() {
                                        if let Some(url) = data
                                            .value
                                            .get(field)
                                            .and_then(Value::as_array)
                                            .and_then(|a| a.first())
                                            .map(|v| text(v, "url"))
                                        {
                                            if let Ok(path) = self.artwork(&url, refresh).await {
                                                result[out] = json!(path);
                                            }
                                        }
                                    }
                                }
                                sources.push(attribution(&data));
                            }
                            Err(e) => errors.push(e),
                        }
                    }
                    if text(&result, "biography").is_empty() {
                        if let Some(bio) = self.wikipedia(&result["musicBrainz"], refresh).await {
                            result["biography"] = bio["text"].clone();
                            result["biographyProvider"] = json!("Wikipedia (CC BY-SA)");
                            sources.push(bio["source"].clone());
                        }
                    }
                }
                Ok(_) => {
                    result["state"] = json!("needs-review");
                    errors.push("MusicBrainz identity does not match this library artist.".into());
                }
                Err(e) => errors.push(e),
            }
        }
        result["sources"] = json!(sources);
        result["warnings"] = json!(errors);
        result["fetchedAt"] = json!(cache::now());
        Ok(result)
    }
    async fn wikipedia(&self, artist: &Value, refresh: bool) -> Option<Value> {
        let relations = artist.get("relations")?.as_array()?;
        let resource = relations
            .iter()
            .filter_map(|r| r.get("url")?.get("resource")?.as_str())
            .find(|s| s.starts_with("https://www.wikidata.org/wiki/Q"))?;
        let q = resource.rsplit('/').next()?;
        if !q[1..].chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let url = Url::parse_with_params(
            "https://www.wikidata.org/w/api.php",
            &[
                ("action", "wbgetentities"),
                ("ids", q),
                ("props", "sitelinks"),
                ("sitefilter", "enwiki"),
                ("format", "json"),
            ],
        )
        .ok()?;
        let entity = self
            .fetch(
                "Wikidata",
                url,
                &format!("wikidata:{q}"),
                30 * 86400,
                refresh,
            )
            .await
            .ok()?;
        let title = entity
            .value
            .get("entities")?
            .get(q)?
            .get("sitelinks")?
            .get("enwiki")?
            .get("title")?
            .as_str()?;
        let url = Url::parse_with_params(
            "https://en.wikipedia.org/w/api.php",
            &[
                ("action", "query"),
                ("prop", "extracts"),
                ("exintro", "1"),
                ("explaintext", "1"),
                ("titles", title),
                ("format", "json"),
            ],
        )
        .ok()?;
        let data = self
            .fetch(
                "Wikipedia",
                url,
                &format!("wikipedia:{title}"),
                30 * 86400,
                refresh,
            )
            .await
            .ok()?;
        let pages = data.value.get("query")?.get("pages")?.as_object()?;
        let extract = pages.values().find_map(|v| v.get("extract")?.as_str())?;
        Some(
            json!({"text":extract,"source":{"provider":"Wikipedia (CC BY-SA)","url":format!("https://en.wikipedia.org/wiki/{}",title.replace(' ',"_")),"fetchedAt":data.fetched_at}}),
        )
    }
    pub async fn album(&self, album: &Value, refresh: bool) -> Result<Value, String> {
        let explicit = albums::explicit_release(album);
        let generic = albums::mbid(&text(album, "musicBrainzId"));
        let mut data = None;
        let mut candidates = Vec::new();
        if let Some(id) = explicit.or(generic) {
            let entry = self
                .mb(
                    &format!("release/{id}"),
                    &[(
                        "inc",
                        "artist-credits+recordings+release-groups+genres+tags",
                    )],
                    refresh,
                )
                .await?;
            if !entry.value.is_null() {
                data = Some(entry);
            }
        }
        if data.is_none() {
            let title = text(album, "name").replace('"', "\\\"");
            let artist = albums::album_artist(album).replace('"', "\\\"");
            let q = format!("release:\"{title}\" AND artist:\"{artist}\"");
            let entry = self
                .mb("release", &[("query", &q), ("limit", "10")], refresh)
                .await?;
            candidates = entry
                .value
                .get("releases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let matches: Vec<_> = candidates
                .iter()
                .filter(|r| release_matches(album, r, false))
                .collect();
            if matches.len() == 1 {
                if let Some(id) = albums::mbid(&text(matches[0], "id")) {
                    let entry = self
                        .mb(
                            &format!("release/{id}"),
                            &[(
                                "inc",
                                "artist-credits+recordings+release-groups+genres+tags",
                            )],
                            refresh,
                        )
                        .await?;
                    data = Some(entry);
                }
            }
        }
        if let Some(entry) = data {
            let verified = release_matches(album, &entry.value, true);
            return Ok(
                json!({"state":if verified{"matched"}else{"needs-review"},"confidence":if verified{"high"}else{"low"},"albumArtist":if verified{json!(entry.value["artist-credit"].as_array().into_iter().flatten().map(|c|format!("{}{}",text(c,"name"),text(c,"joinphrase"))).collect::<String>())}else{Value::Null},"verifiedReleaseId":if verified{entry.value["id"].clone()}else{Value::Null},"release":entry.value,"sources":[attribution(&entry)],"candidates":candidates,"fetchedAt":cache::now()}),
            );
        }
        Ok(
            json!({"state":"unavailable","confidence":"none","sources":[],"candidates":candidates,"fetchedAt":cache::now()}),
        )
    }
    pub async fn lyrics(
        &self,
        song: &Value,
        duration: f64,
        refresh: bool,
    ) -> Result<Value, String> {
        if !duration.is_finite() || !(1.0..=3600.0).contains(&duration) {
            return Err("Actual track duration is required for lyrics matching.".into());
        }
        let key = lyrics::recording_key(song, duration);
        let cached = self.cache.get("lyrics", &key);
        if !refresh {
            if let Some(entry) = &cached {
                if !entry.value["lines"].as_array().is_none_or(|v| v.is_empty()) {
                    let mut value = entry.value.clone();
                    value["cacheState"] = json!(if entry.expires_at > cache::now() {
                        "cached"
                    } else {
                        "stale"
                    });
                    return Ok(value);
                }
            }
        }
        let title = text(song, "title");
        let artist = albums::primary_artist(&text(song, "artist"));
        let album = text(song, "album");
        let d = duration.round().to_string();
        let url = Url::parse_with_params(
            "https://lrclib.net/api/get",
            &[
                ("track_name", title.as_str()),
                ("artist_name", artist.as_str()),
                ("album_name", album.as_str()),
                ("duration", d.as_str()),
            ],
        )
        .map_err(|_| "Invalid lyrics query.".to_string())?;
        let exact = self
            .fetch(
                "LRCLIB",
                url,
                &format!("lrclib:exact:{key}"),
                7 * 86400,
                refresh,
            )
            .await;
        let mut failure = None;
        let mut matched = match exact {
            Ok(e) if lyrics::matches(song, duration, &e.value) => Some(e.value),
            Ok(_) => None,
            Err(e) => {
                failure = Some(e);
                None
            }
        };
        if matched
            .as_ref()
            .is_none_or(|v| lyrics::parse_lrc(&text(v, "syncedLyrics")).is_empty())
        {
            let url = Url::parse_with_params(
                "https://lrclib.net/api/search",
                &[
                    ("track_name", title.as_str()),
                    ("artist_name", artist.as_str()),
                    ("album_name", album.as_str()),
                ],
            )
            .map_err(|_| "Invalid lyrics query.".to_string())?;
            match self
                .fetch(
                    "LRCLIB",
                    url,
                    &format!("lrclib:search:{key}"),
                    7 * 86400,
                    refresh,
                )
                .await
            {
                Ok(e) => {
                    if let Some(v) = e
                        .value
                        .as_array()
                        .and_then(|c| lyrics::best_match(song, duration, c))
                    {
                        if matched.is_none()
                            || !lyrics::parse_lrc(&text(&v, "syncedLyrics")).is_empty()
                        {
                            matched = Some(v);
                        }
                    }
                }
                Err(e) => failure = Some(e),
            }
        }
        let mut value = if let Some(v) = matched {
            let lines = lyrics::parse_lrc(&text(&v, "syncedLyrics"));
            let fresh = json!({"recordingKey":key,"state":if v["instrumental"]==true{"instrumental"}else if !lines.is_empty(){"synchronized"}else if !text(&v,"plainLyrics").is_empty(){"plain"}else{"unavailable"},"lines":lines,"plain":text(&v,"plainLyrics"),"source":{"provider":"LRCLIB","url":format!("https://lrclib.net/api/get/{}",v["id"]),"fetchedAt":cache::now()},"cacheState":"fresh"});
            // Never downgrade valid cached synchronization to a plain result.
            if fresh["lines"].as_array().is_none_or(|v| v.is_empty()) {
                cached
                    .as_ref()
                    .filter(|e| {
                        !e.value["lines"].as_array().is_none_or(|v| v.is_empty())
                            || !text(&e.value, "plain").is_empty()
                    })
                    .map(|e| e.value.clone())
                    .unwrap_or(fresh)
            } else {
                fresh
            }
        } else if let Some(cached) = &cached {
            let mut v = cached.value.clone();
            v["cacheState"] = json!("stale");
            v
        } else {
            json!({"recordingKey":key,"state":"unavailable","lines":[],"plain":"","cacheState":"missing"})
        };
        if let Some(error) = failure {
            value["warning"] = json!(error);
        }
        self.cache.put(
            "lyrics",
            &key,
            &Entry {
                value: value.clone(),
                fetched_at: cache::now(),
                expires_at: cache::now() + 7 * 86400,
                provider: "LRCLIB".into(),
                source: "https://lrclib.net".into(),
            },
        )?;
        Ok(value)
    }
    pub async fn artwork(&self, resource: &str, refresh: bool) -> Result<String, String> {
        if !refresh {
            if let Some(path) = self.cache.image(resource) {
                return Ok(path.to_string_lossy().into_owned());
            }
        }
        let flight = self.flight(&format!("image:{}", cache::hash(resource)))?;
        let _flight = flight.lock().await;
        if !refresh {
            if let Some(path) = self.cache.image(resource) {
                return Ok(path.to_string_lossy().into_owned());
            }
        }
        let url = Url::parse(resource).map_err(|_| "Invalid artwork URL.".to_string())?;
        let host = url.host_str().unwrap_or("");
        if url.scheme() != "https"
            || !url.username().is_empty()
            || url.password().is_some()
            || !(["theaudiodb.com", "fanart.tv"]
                .iter()
                .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}"))))
        {
            return Err("Artwork host is not allowed.".into());
        }
        let _permit = self
            .capacity
            .acquire()
            .await
            .map_err(|_| "Metadata service stopped.")?;
        let stale = || {
            self.cache
                .image(resource)
                .map(|p| p.to_string_lossy().into_owned())
        };
        if let Err(error) = self.slot(host).await {
            return stale().ok_or(error);
        }
        let r = match self.transport.get(url).await {
            Ok(response) if response.status == 200 => response,
            _ => return stale().ok_or_else(|| "Artwork is unavailable.".into()),
        };
        let bytes = tokio::task::spawn_blocking(move || {
            let mut reader = image::ImageReader::new(std::io::Cursor::new(r.body))
                .with_guessed_format()
                .map_err(|_| "Invalid artwork.".to_string())?;
            let mut limits = image::Limits::default();
            limits.max_image_width = Some(12000);
            limits.max_image_height = Some(12000);
            limits.max_alloc = Some(96 * 1024 * 1024);
            reader.limits(limits);
            let image = reader
                .decode()
                .map_err(|_| "Cannot decode artwork.".to_string())?;
            let image = if image.width() > 2560 || image.height() > 1440 {
                image.thumbnail(2560, 1440)
            } else {
                image
            };
            let image = image.to_rgb8();
            let mut bytes = std::io::Cursor::new(Vec::new());
            image::DynamicImage::ImageRgb8(image)
                .write_to(&mut bytes, image::ImageFormat::Jpeg)
                .map_err(|_| "Cannot cache artwork.".to_string())?;
            Ok::<_, String>(bytes.into_inner())
        })
        .await
        .map_err(|_| "Artwork decoder stopped.".to_string())?;
        let bytes = match bytes {
            Ok(bytes) => bytes,
            Err(error) => return stale().ok_or(error),
        };
        Ok(self
            .cache
            .put_image(resource, &bytes)?
            .to_string_lossy()
            .into_owned())
    }
}
pub fn attribution(e: &Entry) -> Value {
    json!({"provider":e.provider,"url":e.source,"fetchedAt":e.fetched_at,"cacheState":if e.expires_at>cache::now(){"cached"}else{"stale"}})
}
pub fn artist_matches(name: &str, candidate: &Value) -> bool {
    let name = albums::normalize(name);
    !name.is_empty()
        && (albums::normalize(&text(candidate, "name")) == name
            || candidate
                .get("aliases")
                .and_then(Value::as_array)
                .is_some_and(|a| {
                    a.iter()
                        .any(|a| albums::normalize(&text(a, "name")) == name)
                }))
}
pub fn release_matches(album: &Value, release: &Value, tracks_required: bool) -> bool {
    if albums::normalize(&text(album, "name")) != albums::normalize(&text(release, "title")) {
        return false;
    }
    let a = albums::normalize(&albums::album_artist(album));
    let trusted_inference = tracks_required
        && album["albumArtistInferred"] == true
        && albums::explicit_release(album).or_else(|| albums::mbid(&text(album, "musicBrainzId")))
            == albums::mbid(&text(release, "id"))
        && albums::mbid(&text(release, "id")).is_some();
    if a.is_empty() && !trusted_inference {
        return false;
    }
    let credits = release
        .get("artist-credit")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let joined = credits
        .iter()
        .map(|c| format!("{}{}", text(c, "name"), text(c, "joinphrase")))
        .collect::<String>();
    if albums::normalize(&joined) != a
        && !credits
            .iter()
            .any(|c| albums::normalize(&text(c.get("artist").unwrap_or(c), "name")) == a)
        && !trusted_inference
    {
        return false;
    }
    if let Some(y) = album["year"].as_u64() {
        if y > 0 && !text(release, "date").starts_with(&y.to_string()) {
            return false;
        }
    }
    let edition = ["albumVersion", "version", "releaseComment", "edition"]
        .iter()
        .map(|k| text(album, k))
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if !edition.is_empty() {
        let remote = albums::normalize(&format!(
            "{} {} {}",
            text(release, "title"),
            text(release, "disambiguation"),
            release
                .get("release-group")
                .map(|g| text(g, "disambiguation"))
                .unwrap_or_default()
        ));
        if !albums::normalize(&edition)
            .split_whitespace()
            .all(|token| remote.split_whitespace().any(|r| r == token))
        {
            return false;
        }
    }
    if tracks_required {
        let local = album
            .get("song")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if local.is_empty() {
            return false;
        }
        let remote = release
            .get("media")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .flat_map(|m| {
                m.get("tracks")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(move |t| (m["position"].as_u64().unwrap_or(1), t))
            })
            .collect::<Vec<_>>();
        if remote.is_empty()
            || !local.iter().all(|s| {
                remote.iter().any(|(disc, t)| {
                    albums::normalize(&text(s, "title")) == albums::normalize(&text(t, "title"))
                        && s["discNumber"].as_u64().is_none_or(|d| d == *disc)
                        && s["track"]
                            .as_u64()
                            .is_none_or(|n| t["position"].as_u64().is_none_or(|r| n == r))
                })
            })
        {
            return false;
        }
    }
    true
}
