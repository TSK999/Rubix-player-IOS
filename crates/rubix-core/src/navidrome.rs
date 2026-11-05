use crate::config::ServerConfig;
use reqwest::{Client, Response};
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::RwLock;
use url::Url;
use uuid::Uuid;
use zeroize::Zeroizing;

pub type Params = Vec<(String, String)>;

#[derive(Clone)]
pub struct Session {
    pub server: ServerConfig,
    password: Arc<Zeroizing<String>>,
}

impl Session {
    pub fn new(url: &str, username: &str, password: String) -> Result<Self, String> {
        let url = normalize_server(url)?;
        let username = username.trim().to_string();
        if username.is_empty() || username.len() > 256 || password.is_empty() {
            return Err("Enter a username and password.".into());
        }
        Ok(Self {
            server: ServerConfig { url, username },
            password: Arc::new(Zeroizing::new(password)),
        })
    }

    pub fn request_url(&self, endpoint: &str, params: &Params) -> Result<Url, String> {
        let mut url = Url::parse(&self.server.url)
            .and_then(|u| u.join(&format!("rest/{endpoint}.view")))
            .map_err(|_| "Invalid server address.")?;
        let salt = Uuid::new_v4().simple().to_string();
        let token = token(self.password.as_str(), &salt);
        url.query_pairs_mut()
            .extend_pairs([
                ("u", self.server.username.as_str()),
                ("t", token.as_str()),
                ("s", salt.as_str()),
                ("v", "1.16.1"),
                ("c", "RubixPlayer"),
                ("f", "json"),
            ])
            .extend_pairs(params.iter().map(|(k, v)| (k.as_str(), v.as_str())));
        Ok(url)
    }

    pub fn namespace(&self) -> String {
        format!(
            "{:x}",
            md5::compute(format!("{}\n{}", self.server.url, self.server.username))
        )
    }
}

pub fn token(password: &str, salt: &str) -> String {
    let input = Zeroizing::new(format!("{password}{salt}"));
    format!("{:x}", md5::compute(input.as_bytes()))
}

pub fn normalize_server(input: &str) -> Result<String, String> {
    let mut url = Url::parse(input.trim())
        .map_err(|_| "Enter a full server address, including http:// or https://.")?;
    if !["http", "https"].contains(&url.scheme()) || url.host_str().is_none() {
        return Err("Use an HTTP or HTTPS server address.".into());
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Enter the server address without credentials, query parameters, or a fragment.".into(),
        );
    }
    let path = format!("{}/", url.path().trim_end_matches('/'));
    url.set_path(&path);
    Ok(url.to_string())
}

pub fn validate_call(endpoint: &str, params: &Params) -> Result<(), String> {
    let allowed: &[&str] = match endpoint {
        "ping" | "getArtists" | "getPlaylists" | "getStarred2" | "getOpenSubsonicExtensions" => &[],
        "getAlbumList2" => &["type", "size", "offset", "fromYear", "toYear", "genre"],
        "getAlbum" | "getArtist" | "getSong" | "getPlaylist" => &["id"],
        "search3" => &[
            "query",
            "artistCount",
            "artistOffset",
            "albumCount",
            "albumOffset",
            "songCount",
            "songOffset",
        ],
        "createPlaylist" => &["name", "playlistId", "songId"],
        "updatePlaylist" => &["playlistId", "name", "songIdToAdd", "songIndexToRemove"],
        "star" | "unstar" => &["id", "albumId", "artistId"],
        "scrobble" => &["id", "time", "submission"],
        _ => return Err("Unsupported server operation.".into()),
    };
    if params.len() > 10_000
        || params
            .iter()
            .any(|(k, v)| !allowed.contains(&k.as_str()) || v.len() > 2048)
    {
        return Err("Invalid server parameters.".into());
    }
    Ok(())
}

pub struct Navidrome {
    pub client: Client,
    pub session: RwLock<Option<Session>>,
    pub cache_root: PathBuf,
    pub(crate) cache_io: RwLock<()>,
    cache_generation: AtomicU64,
}

impl Navidrome {
    pub fn new(cache_root: PathBuf) -> Result<Self, String> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .read_timeout(Duration::from_secs(60))
            // Never forward an authenticated request to a redirected host.
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("RubixPlayer/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|_| "Cannot initialize networking.")?;
        Ok(Self {
            client,
            session: RwLock::new(None),
            cache_root,
            cache_io: RwLock::new(()),
            cache_generation: AtomicU64::new(0),
        })
    }

    pub async fn current(&self) -> Result<Session, String> {
        self.session
            .read()
            .await
            .clone()
            .ok_or_else(|| "Connect to a Navidrome server first.".into())
    }

    pub async fn json_with(
        &self,
        session: &Session,
        endpoint: &str,
        params: &Params,
    ) -> Result<Value, String> {
        validate_call(endpoint, params)?;
        crate::diagnostics::event(
            "request",
            serde_json::json!({"endpoint":endpoint,"offset":params.iter().find(|(k,_)|k=="offset"||k=="songOffset").and_then(|(_,v)|v.parse::<u64>().ok()),"size":params.iter().find(|(k,_)|k=="size"||k=="songCount").and_then(|(_,v)|v.parse::<u64>().ok())}),
        );
        let url = session.request_url(endpoint, params)?;
        let response = self
            .client
            .get(url)
            .timeout(Duration::from_secs(25))
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    "Server request timed out."
                } else {
                    "Cannot connect to server. Check the address and try again."
                }
            })?;
        crate::diagnostics::event(
            "response",
            serde_json::json!({"endpoint":endpoint,"status":response.status().as_u16()}),
        );
        check_status(&response)?;
        let data: Value = response
            .json()
            .await
            .map_err(|_| "Server returned an invalid response. Check the server address.")?;
        let payload = data
            .get("subsonic-response")
            .ok_or("Server did not return a Subsonic response.")?;
        if payload.get("status").and_then(Value::as_str) != Some("ok") {
            let code = payload
                .pointer("/error/code")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            return Err(match code {
                40 | 41 | 42 | 43 | 44 => {
                    "Authentication failed. Check your username and password in Settings."
                }
                50 => "Your server account does not have permission for this operation.",
                70 => "This item is no longer available on the server.",
                _ => "The server could not complete this operation.",
            }
            .into());
        }
        crate::diagnostics::event(
            "received",
            serde_json::json!({"endpoint":endpoint,"albums":payload.pointer("/albumList2/album").or_else(||payload.pointer("/searchResult3/album")).and_then(Value::as_array).map(Vec::len).unwrap_or(0),"tracks":payload.pointer("/album/song").or_else(||payload.pointer("/searchResult3/song")).and_then(Value::as_array).map(Vec::len).unwrap_or(0)}),
        );
        Ok(payload.clone())
    }

    pub async fn call(&self, endpoint: &str, params: &Params) -> Result<Value, String> {
        validate_call(endpoint, params)?;
        let session = self.current().await?;
        let dir = self.cache_root.join("metadata").join(session.namespace());
        let cacheable = matches!(
            endpoint,
            "getAlbum"
                | "getArtist"
                | "getArtists"
                | "getAlbumList2"
                | "getPlaylists"
                | "getPlaylist"
                | "getStarred2"
        ) || (endpoint == "search3"
            && params.iter().any(|(k, v)| k == "query" && v.is_empty()));
        let generation = self.cache_generation();
        let key = format!(
            "{:x}.json",
            md5::compute(
                serde_json::to_vec(&(endpoint, params, generation))
                    .map_err(|_| "Cannot cache library metadata.")?
            )
        );
        let path = dir.join(key);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        if cacheable {
            let _read = self.cache_io.read().await;
            if let Ok(bytes) = tokio::fs::read(&path).await {
                if let Ok(cached) = serde_json::from_slice::<Value>(&bytes) {
                    if cached.get("expires").and_then(Value::as_u64).unwrap_or(0) > now {
                        if let Some(payload) = cached.get("payload") {
                            crate::diagnostics::event(
                                "cache",
                                serde_json::json!({"endpoint":endpoint,"hit":true}),
                            );
                            return Ok(payload.clone());
                        }
                    }
                }
            }
        }
        crate::diagnostics::event(
            "cache",
            serde_json::json!({"endpoint":endpoint,"hit":false}),
        );
        let payload = self.json_with(&session, endpoint, params).await?;
        if cacheable {
            let _write = self.cache_io.write().await;
            if generation == self.cache_generation() {
                let write = async {
                    tokio::fs::create_dir_all(&dir).await?;
                    let bytes = serde_json::to_vec(
                        &serde_json::json!({"expires":now + 60,"payload":payload}),
                    )
                    .map_err(std::io::Error::other)?;
                    tokio::fs::write(&path, bytes).await
                }
                .await;
                if let Err(error) = write {
                    crate::diagnostics::event(
                        "cache-write-error",
                        serde_json::json!({"endpoint":endpoint,"kind":format!("{:?}",error.kind()),"error":error.to_string()}),
                    );
                }
            }
        } else if matches!(
            endpoint,
            "createPlaylist" | "updatePlaylist" | "star" | "unstar" | "scrobble"
        ) {
            // In-flight older GETs cannot refill a cache invalidated by a mutation.
            self.invalidate_cache().await;
        }
        Ok(payload)
    }

    pub(crate) fn cache_generation(&self) -> u64 {
        self.cache_generation.load(Ordering::Acquire)
    }
    pub async fn invalidate_cache(&self) {
        let _write = self.cache_io.write().await;
        self.cache_generation.fetch_add(1, Ordering::AcqRel);
    }
    pub async fn clear_cache(&self) -> Result<(), String> {
        // Every request/cover read and write shares this gate. Network streaming
        // never holds it. Only these disposable directories are removed.
        let _write = self.cache_io.write().await;
        self.cache_generation.fetch_add(1, Ordering::AcqRel);
        for category in ["metadata", "artwork"] {
            let path = self.cache_root.join(category);
            let mut failure = None;
            for attempt in 0..3 {
                match tokio::fs::remove_dir_all(&path).await {
                    Ok(()) => {
                        failure = None;
                        break;
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        failure = None;
                        break;
                    }
                    Err(error) => failure = Some(error),
                }
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(40 * (attempt + 1))).await;
                }
            }
            if let Some(error) = failure {
                crate::diagnostics::event(
                    "cache-clear-error",
                    serde_json::json!({"category":category,"path":path,"kind":format!("{:?}",error.kind()),"error":error.to_string()}),
                );
                return Err(format!("Cannot clear the {category} cache at {}: {error} ({:?}). Retry after the file lock or permissions issue is resolved.", path.display(), error.kind()));
            }
        }
        crate::diagnostics::event(
            "cache-cleared",
            serde_json::json!({"categories":["metadata","artwork"]}),
        );
        Ok(())
    }
}

pub fn check_status(response: &Response) -> Result<(), String> {
    match response.status().as_u16() {
        200..=299 => Ok(()),
        301..=399 => Err("Server redirected the request. Enter the final server address.".into()),
        401 | 403 => Err("Authentication failed. Check your server credentials.".into()),
        404 => Err("Server endpoint or music file was not found.".into()),
        _ => Err("Server request failed. Try again.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{response::Redirect, routing::get, Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::net::TcpListener;
    #[test]
    fn authentication_matches_subsonic_reference() {
        assert_eq!(
            token("sesame", "c19b2d"),
            "26719a1196d2a940705a59634eb18eab"
        );
    }
    #[test]
    fn accepts_private_and_nested_server_addresses() {
        assert_eq!(
            normalize_server("http://100.100.1.2:4533").unwrap(),
            "http://100.100.1.2:4533/"
        );
        let s = Session::new(
            "https://music.example.com/navidrome",
            "listener",
            "secret".into(),
        )
        .unwrap();
        let url = s.request_url("ping", &vec![]).unwrap();
        assert_eq!(url.path(), "/navidrome/rest/ping.view");
        assert!(!url.as_str().contains("secret"));
        assert!(!url.query_pairs().any(|(k, _)| k == "p"));
    }
    #[test]
    fn blocks_embedded_credentials_and_arbitrary_api_parameters() {
        for url in [
            "file:///etc/passwd",
            "http://user:password@host",
            "https://host/?t=secret",
            "https://host/#fragment",
        ] {
            assert!(normalize_server(url).is_err());
        }
        assert!(validate_call("deleteMusicFolder", &vec![]).is_err());
        assert!(validate_call("search3", &vec![("u".into(), "other-user".into())]).is_err());
    }

    #[tokio::test]
    async fn authentication_failures_never_return_server_supplied_secrets() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let router = Router::new().route("/rest/ping.view", get(|| async {
            Json(serde_json::json!({"subsonic-response":{"status":"failed","error":{"code":40,"message":"secret-password at https://host/?t=secret-token"}}}))
        }));
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let temp = tempfile::tempdir().unwrap();
        let api = Navidrome::new(temp.path().to_path_buf()).unwrap();
        let session = Session::new(
            &format!("http://{address}"),
            "tester",
            "secret-password".into(),
        )
        .unwrap();
        let error = api.json_with(&session, "ping", &vec![]).await.unwrap_err();
        assert!(error.contains("Authentication failed"));
        assert!(!error.contains("secret-password"));
        assert!(!error.contains("secret-token"));
        task.abort();
    }

    #[tokio::test]
    async fn authenticated_requests_do_not_follow_redirects() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let router = Router::new().route(
            "/rest/ping.view",
            get(|| async { Redirect::temporary("https://other-host.example/rest/ping.view") }),
        );
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let temp = tempfile::tempdir().unwrap();
        let api = Navidrome::new(temp.path().to_path_buf()).unwrap();
        let session =
            Session::new(&format!("http://{address}"), "tester", "password".into()).unwrap();
        assert!(api
            .json_with(&session, "ping", &vec![])
            .await
            .unwrap_err()
            .contains("redirected"));
        task.abort();
    }

    #[tokio::test]
    async fn metadata_is_cached_and_invalidated_after_mutation() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let router = Router::new()
            .route("/rest/getAlbum.view", get(move || { let count = counter.clone(); async move {
                count.fetch_add(1, Ordering::SeqCst);
                Json(serde_json::json!({"subsonic-response":{"status":"ok","album":{"id":"a","name":"Album"}}}))
            }}))
            .route("/rest/star.view", get(|| async { Json(serde_json::json!({"subsonic-response":{"status":"ok"}})) }));
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let temp = tempfile::tempdir().unwrap();
        let api = Navidrome::new(temp.path().to_path_buf()).unwrap();
        *api.session.write().await =
            Some(Session::new(&format!("http://{address}"), "tester", "password".into()).unwrap());
        let params = vec![("id".into(), "a".into())];
        api.call("getAlbum", &params).await.unwrap();
        api.call("getAlbum", &params).await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        api.call("star", &vec![("albumId".into(), "a".into())])
            .await
            .unwrap();
        api.call("getAlbum", &params).await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        task.abort();
    }
}
