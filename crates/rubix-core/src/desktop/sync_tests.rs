use super::{albums::text, catalog::Library};
use crate::navidrome::{Navidrome, Session};
use axum::{
    extract::{Path, Query, State},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    future::IntoFuture,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
};
use tokio::sync::Notify;

struct Server {
    albums: Mutex<Vec<Value>>,
    page_snapshot: Mutex<Vec<Value>>,
    pages: Mutex<Vec<usize>>,
    failed: AtomicBool,
    stuck: AtomicBool,
    block: AtomicBool,
    started: Notify,
    release: Notify,
    scans: AtomicUsize,
    covers: Mutex<HashMap<String, Vec<u8>>>,
    cover_block: AtomicBool,
    cover_started: Notify,
    cover_release: Notify,
}
fn album(id: &str, title: &str, cover: Option<&str>) -> Value {
    let mut a = json!({"id":id,"name":title,"artist":"Frozy","artistId":"frozy","albumArtist":"Frozy","year":2024,"created":"1999-01-01T00:00:00Z","song":[{"id":format!("song-{id}"),"title":"Same recording title","artist":"Frozy feat. Guest","album":title,"albumId":id,"duration":120,"track":1}]});
    if let Some(cover) = cover {
        a["coverArt"] = json!(cover);
        a["song"][0]["coverArt"] = json!(cover);
    }
    a
}
fn imported() -> Vec<Value> {
    vec![
        album("pink", "kompa pasión", Some("cover-pink")),
        album("blue", "Kompa (Rarin Version)", Some("cover-blue")),
        album("no-cover", "別のアルバム", None),
        album("old", "Older album", Some("cover-old")),
    ]
}
async fn handle(
    State(s): State<Arc<Server>>,
    Path(endpoint): Path<String>,
    Query(p): Query<HashMap<String, String>>,
) -> Response {
    let endpoint = endpoint.trim_end_matches(".view");
    if endpoint == "getCoverArt" {
        let bytes = s
            .covers
            .lock()
            .unwrap()
            .get(p.get("id").map(String::as_str).unwrap_or(""))
            .cloned()
            .unwrap_or_default();
        if s.cover_block.swap(false, Ordering::SeqCst) {
            s.cover_started.notify_one();
            s.cover_release.notified().await;
        }
        return ([("content-type", "image/png")], bytes).into_response();
    }
    if s.failed.load(Ordering::SeqCst) {
        return (axum::http::StatusCode::SERVICE_UNAVAILABLE, "offline").into_response();
    }
    let snapshot = s.albums.lock().unwrap().clone();
    let mut data = match endpoint {
        "getAlbumList2" => {
            assert_eq!(p.get("type").map(String::as_str), Some("newest"));
            assert_eq!(p.get("size").map(String::as_str), Some("500"));
            let offset = p.get("offset").unwrap().parse::<usize>().unwrap();
            s.pages.lock().unwrap().push(offset);
            if offset == 0 { *s.page_snapshot.lock().unwrap() = s.albums.lock().unwrap().clone(); }
            let albums = s.page_snapshot.lock().unwrap().clone();
            if offset == 0 {
                s.scans.fetch_add(1, Ordering::SeqCst);
            }
            if offset == 0 && s.block.swap(false, Ordering::SeqCst) {
                s.started.notify_one();
                s.release.notified().await;
            }
            // A server may impose a smaller page than the requested size.
            let from = if s.stuck.load(Ordering::SeqCst) {
                0
            } else {
                offset
            };
            let summaries = albums
                .into_iter()
                .skip(from)
                .take(2)
                .map(|mut a| {
                    a.as_object_mut().unwrap().remove("song");
                    a
                })
                .collect::<Vec<_>>();
            json!({"albumList2":{"album":summaries}})
        }
        "getAlbum" => {
            let mut a = s
                .albums
                .lock()
                .unwrap()
                .iter()
                .find(|a| text(a, "id") == p["id"])
                .cloned()
                .unwrap();
            // Navidrome list fields must survive a detail response that omits them.
            a.as_object_mut().unwrap().remove("created");
            a.as_object_mut().unwrap().remove("coverArt");
            json!({"album":a})
        }
        "getSong" => {
            json!({"song":s.albums.lock().unwrap().iter().flat_map(|a|a["song"].as_array().unwrap()).find(|v|text(v,"id")==p["id"]).cloned().unwrap()})
        }
        "getArtists" => {
            json!({"artists":{"index":[{"artist":[{"id":"frozy","name":"Frozy","albumCount":s.albums.lock().unwrap().len()}]}]}})
        }
        "search3" => {
            json!({"searchResult3":{"album":snapshot.iter().take(2).cloned().collect::<Vec<_>>(),"song":snapshot.iter().take(2).flat_map(|a|a["song"].as_array().unwrap()).cloned().collect::<Vec<_>>()}})
        }
        "star" | "unstar" => json!({}),
        _ => panic!("Unexpected fixture endpoint: {endpoint}"),
    };
    data["status"] = json!("ok");
    Json(json!({"subsonic-response":data})).into_response()
}
struct Harness {
    root: tempfile::TempDir,
    server: Arc<Server>,
    task: tokio::task::JoinHandle<std::io::Result<()>>,
    api: Arc<Navidrome>,
    library: Arc<Library>,
    session: Session,
}
impl Drop for Harness {
    fn drop(&mut self) {
        self.task.abort();
    }
}
impl Harness {
    async fn new() -> Self {
        let server = Arc::new(Server {
            albums: Mutex::new(vec![album("old", "Older album", Some("cover-old"))]),
            page_snapshot: Mutex::new(vec![]),
            pages: Mutex::new(vec![]),
            failed: AtomicBool::new(false),
            stuck: AtomicBool::new(false),
            block: AtomicBool::new(false),
            started: Notify::new(),
            release: Notify::new(),
            scans: AtomicUsize::new(0),
            covers: Mutex::new(HashMap::new()),
            cover_block: AtomicBool::new(false),
            cover_started: Notify::new(),
            cover_release: Notify::new(),
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(
            axum::serve(
                listener,
                Router::new()
                    .route("/rest/{endpoint}", get(handle))
                    .with_state(server.clone()),
            )
            .into_future(),
        );
        let root = tempfile::tempdir().unwrap();
        let api = Arc::new(Navidrome::new(root.path().join("http-cache")).unwrap());
        let session = Session::new(
            &format!("http://{addr}"),
            "fixture",
            "fixture-password".into(),
        )
        .unwrap();
        *api.session.write().await = Some(session.clone());
        let library = Library::new(root.path().join("state"), api.clone()).unwrap();
        Self {
            root,
            server,
            task,
            api,
            library,
            session,
        }
    }
    async fn sync(&self, clear: bool) -> Result<super::catalog::SyncReceipt, String> {
        self.library
            .synchronize(&self.session.namespace(), self.session.clone(), clear)
            .await
    }
    async fn newest(&self) -> Vec<Value> {
        self.library
            .call(
                &self.session.namespace(),
                None,
                "getAlbumList2",
                &vec![
                    ("type".into(), "newest".into()),
                    ("size".into(), "100".into()),
                ],
            )
            .await
            .unwrap()["albumList2"]["album"]
            .as_array()
            .unwrap()
            .clone()
    }
}

#[tokio::test]
async fn refresh_pages_until_empty_preserves_unicode_ids_server_order_and_restart() {
    let h = Harness::new().await;
    let first = h.sync(false).await.unwrap();
    assert_eq!(first.source_albums, 1);
    *h.server.albums.lock().unwrap() = imported();
    h.server.pages.lock().unwrap().clear();
    let receipt = h.sync(false).await.unwrap();
    assert!(receipt.fresh);
    assert_eq!(receipt.sync_revision, first.sync_revision + 1);
    assert_eq!(
        (receipt.albums, receipt.source_albums, receipt.tracks),
        (4, 4, 4)
    );
    assert_eq!(*h.server.pages.lock().unwrap(), vec![0, 2, 4]);
    let albums = h.newest().await;
    assert_eq!(
        albums.iter().map(|a| text(a, "name")).collect::<Vec<_>>(),
        vec![
            "kompa pasión",
            "Kompa (Rarin Version)",
            "別のアルバム",
            "Older album"
        ]
    );
    let cat = h.library.catalog(&h.session.namespace()).await;
    let cat = cat.lock().await;
    assert_eq!(cat.song("song-pink").unwrap()["albumId"], "pink");
    assert_eq!(cat.song("song-blue").unwrap()["albumId"], "blue");
    assert_eq!(albums[0]["coverArt"], "cover-pink");
    assert_eq!(albums[1]["coverArt"], "cover-blue");
    assert!(albums[2].get("coverArt").is_none() || albums[2]["coverArt"].as_str() == Some(""));
    assert_eq!(cat.raw[0]["created"], "1999-01-01T00:00:00Z");
    drop(cat);
    let restarted = Library::new(h.root.path().join("state"), h.api.clone()).unwrap();
    let restored = restarted
        .call(
            &h.session.namespace(),
            None,
            "getAlbumList2",
            &vec![("type".into(), "newest".into())],
        )
        .await
        .unwrap();
    assert_eq!(restored["albumList2"]["album"], json!(albums));
}
#[tokio::test]
async fn live_search_can_find_imports_before_the_index_and_open_original_ids() {
    let h = Harness::new().await;
    h.sync(false).await.unwrap();
    *h.server.albums.lock().unwrap() = imported();
    let result = h
        .library
        .call(
            &h.session.namespace(),
            Some(h.session.clone()),
            "search3",
            &vec![("query".into(), "Frozy".into())],
        )
        .await
        .unwrap();
    assert_eq!(result["searchResult3"]["song"][0]["id"], "song-pink");
    assert_eq!(result["searchResult3"]["song"][1]["id"], "song-blue");
    let album = h
        .library
        .call(
            &h.session.namespace(),
            Some(h.session.clone()),
            "getAlbum",
            &vec![("id".into(), "pink".into())],
        )
        .await
        .unwrap();
    assert_eq!(album["album"]["name"], "kompa pasión");
    let track = h
        .library
        .call(
            &h.session.namespace(),
            Some(h.session.clone()),
            "getSong",
            &vec![("id".into(), "song-blue".into())],
        )
        .await
        .unwrap();
    assert_eq!(track["song"]["albumId"], "blue");
}
#[tokio::test]
async fn concurrent_refreshes_share_one_commit_and_manual_refresh_follows_old_automatic_scan() {
    let h = Harness::new().await;
    h.sync(false).await.unwrap();
    h.server.block.store(true, Ordering::SeqCst);
    let a = {
        let l = h.library.clone();
        let s = h.session.clone();
        tokio::spawn(async move { l.synchronize(&s.namespace(), s, false).await })
    };
    h.server.started.notified().await;
    let b = {
        let l = h.library.clone();
        let s = h.session.clone();
        tokio::spawn(async move { l.synchronize(&s.namespace(), s, false).await })
    };
    // Allow the second caller to join the still blocked request.
    tokio::task::yield_now().await;
    h.server.release.notify_one();
    let (a, b) = (a.await.unwrap().unwrap(), b.await.unwrap().unwrap());
    assert_eq!(a.sync_revision, b.sync_revision);
    assert_eq!(h.server.scans.load(Ordering::SeqCst), 2);
    h.server.block.store(true, Ordering::SeqCst);
    h.library
        .start_scan(&h.session.namespace(), h.session.clone());
    h.server.started.notified().await;
    *h.server.albums.lock().unwrap() = imported();
    let refresh = {
        let l = h.library.clone();
        let s = h.session.clone();
        tokio::spawn(async move { l.synchronize(&s.namespace(), s, false).await })
    };
    h.server.release.notify_one();
    let next = refresh.await.unwrap().unwrap();
    assert_eq!(next.source_albums, 4);
    assert_eq!(next.sync_revision, a.sync_revision + 2);
    assert_eq!(h.newest().await[0]["name"], "kompa pasión");
}
#[tokio::test]
async fn scan_errors_and_nonadvancing_pages_keep_the_previous_index_and_retry() {
    let h = Harness::new().await;
    h.sync(false).await.unwrap();
    h.server.failed.store(true, Ordering::SeqCst);
    assert!(h.sync(false).await.is_err());
    assert_eq!(h.newest().await.len(), 1);
    h.server.failed.store(false, Ordering::SeqCst);
    h.server.stuck.store(true, Ordering::SeqCst);
    assert!(h.sync(false).await.unwrap_err().contains("pagination"));
    assert_eq!(h.newest().await.len(), 1);
    h.server.stuck.store(false, Ordering::SeqCst);
    *h.server.albums.lock().unwrap() = imported();
    assert_eq!(h.sync(false).await.unwrap().source_albums, 4);
}
#[tokio::test]
async fn favorites_changed_during_refresh_survive_the_new_index() {
    let h = Harness::new().await;
    h.sync(false).await.unwrap();
    h.server.block.store(true, Ordering::SeqCst);
    let refresh = {
        let library = h.library.clone();
        let session = h.session.clone();
        tokio::spawn(async move { library.synchronize(&session.namespace(), session, false).await })
    };
    h.server.started.notified().await;
    h.library.call(&h.session.namespace(), Some(h.session.clone()), "star", &vec![("id".into(), "song-old".into())]).await.unwrap();
    h.server.release.notify_one();
    refresh.await.unwrap().unwrap();
    let catalog = h.library.catalog(&h.session.namespace()).await;
    assert!(catalog.lock().await.song("song-old").unwrap().get("starred").is_some());
}
#[tokio::test]
async fn a_recent_persisted_index_is_checked_again_after_application_restart() {
    let h = Harness::new().await;
    h.sync(false).await.unwrap();
    *h.server.albums.lock().unwrap() = imported();
    let restarted = Library::new(h.root.path().join("state"), h.api.clone()).unwrap();
    restarted.ensure(&h.session.namespace(), Some(h.session.clone()), false).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let catalog = restarted.catalog(&h.session.namespace()).await;
            if catalog.lock().await.sync_revision == 2 { break; }
            tokio::task::yield_now().await;
        }
    }).await.unwrap();
    let albums = restarted.call(&h.session.namespace(), None, "getAlbumList2", &vec![("type".into(), "newest".into())]).await.unwrap();
    assert_eq!(albums["albumList2"]["album"][0]["name"], "kompa pasión");
    assert_eq!(h.server.scans.load(Ordering::SeqCst), 2);
}
#[tokio::test]
async fn clearing_only_http_caches_preserves_unrelated_data_and_recovers_from_real_failure() {
    let h = Harness::new().await;
    h.sync(false).await.unwrap();
    std::fs::create_dir_all(&h.api.cache_root).unwrap();
    for name in [
        "settings.json",
        "themes.json",
        "playlists.json",
        "history.json",
    ] {
        std::fs::write(h.api.cache_root.join(name), name).unwrap();
    }
    let metadata = h.api.cache_root.join("metadata");
    std::fs::create_dir_all(&metadata).unwrap();
    std::fs::write(metadata.join("old"), b"cached").unwrap();
    let artwork = h.api.cache_root.join("artwork");
    std::fs::create_dir_all(&artwork).unwrap();
    std::fs::write(artwork.join("old"), b"cached").unwrap();
    h.sync(true).await.unwrap();
    assert!(!metadata.exists());
    assert!(!artwork.exists());
    for name in [
        "settings.json",
        "themes.json",
        "playlists.json",
        "history.json",
    ] {
        assert_eq!(
            std::fs::read_to_string(h.api.cache_root.join(name)).unwrap(),
            name
        );
    }
    std::fs::write(&metadata, b"blocked path is a file").unwrap();
    let error = h.sync(true).await.unwrap_err();
    assert!(error.contains("metadata"));
    assert!(error.contains("http-cache"));
    assert_eq!(h.newest().await.len(), 1);
    *h.server.albums.lock().unwrap() = imported();
    // Refresh remains usable even if an optional cache directory cannot be deleted.
    assert_eq!(h.sync(false).await.unwrap().source_albums, 4);
    std::fs::remove_file(&metadata).unwrap();
    assert!(h.sync(true).await.is_ok());
}
fn png(color: [u8; 3]) -> Vec<u8> {
    let img = image::RgbImage::from_pixel(2, 2, image::Rgb(color));
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(img)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}
#[tokio::test]
async fn artwork_revision_refetches_embedded_bytes_without_sharing_ids_or_rotating_playback() {
    let h = Harness::new().await;
    let pink = png([240, 70, 150]);
    let blue = png([50, 90, 200]);
    let updated = png([255, 120, 180]);
    h.server
        .covers
        .lock()
        .unwrap()
        .extend([("pink".into(), pink.clone()), ("blue".into(), blue.clone())]);
    let proxy = crate::proxy::start(h.api.clone()).await.unwrap();
    let base = proxy.base_url().await;
    let client = reqwest::Client::new();
    async fn bytes(c: &reqwest::Client, url: String) -> Vec<u8> {
        let r = c.get(url).send().await.unwrap();
        assert!(r.status().is_success());
        r.bytes().await.unwrap().to_vec()
    }
    assert_eq!(
        bytes(&client, format!("{base}/cover/pink?revision=1")).await,
        pink
    );
    assert_eq!(
        bytes(&client, format!("{base}/cover/blue?revision=1")).await,
        blue
    );
    h.server
        .covers
        .lock()
        .unwrap()
        .insert("pink".into(), updated.clone());
    assert_eq!(
        bytes(&client, format!("{base}/cover/pink?revision=1")).await,
        pink
    );
    assert_eq!(
        bytes(&client, format!("{base}/cover/pink?revision=2")).await,
        updated
    );
    assert_eq!(proxy.base_url().await, base);
    h.api.clear_cache().await.unwrap();
    assert_eq!(
        bytes(&client, format!("{base}/cover/blue?revision=2")).await,
        blue
    );
}
#[tokio::test]
async fn cover_response_started_before_clear_cannot_repopulate_the_old_cache() {
    let h = Harness::new().await;
    let old = png([10, 20, 30]);
    let new = png([240, 80, 160]);
    h.server
        .covers
        .lock()
        .unwrap()
        .insert("cover".into(), old.clone());
    let proxy = crate::proxy::start(h.api.clone()).await.unwrap();
    let url = format!("{}/cover/cover?revision=1", proxy.base_url().await);
    h.server.cover_block.store(true, Ordering::SeqCst);
    let pending = {
        let url = url.clone();
        tokio::spawn(async move { reqwest::get(url).await.unwrap().bytes().await.unwrap() })
    };
    h.server.cover_started.notified().await;
    h.api.clear_cache().await.unwrap();
    h.server
        .covers
        .lock()
        .unwrap()
        .insert("cover".into(), new.clone());
    h.server.cover_release.notify_one();
    assert_eq!(pending.await.unwrap().as_ref(), old.as_slice());
    assert_eq!(
        reqwest::get(url)
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap()
            .as_ref(),
        new.as_slice()
    );
}
#[cfg(windows)]
#[tokio::test]
async fn windows_locked_cache_file_reports_the_os_error_and_can_be_retried() {
    use std::os::windows::fs::OpenOptionsExt;
    let h = Harness::new().await;
    let path = h.api.cache_root.join("artwork");
    std::fs::create_dir_all(&path).unwrap();
    let file = path.join("locked");
    std::fs::write(&file, b"cache").unwrap();
    let locked = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&file)
        .unwrap();
    let error = h.api.clear_cache().await.unwrap_err();
    assert!(error.contains("artwork"));
    assert!(error.contains("os error"));
    drop(locked);
    h.api.clear_cache().await.unwrap();
    assert!(!path.exists());
}
