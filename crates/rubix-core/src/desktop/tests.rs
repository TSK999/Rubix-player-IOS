use super::{albums::*, cache::*, lyrics::*, providers::*};
use futures_util::{future::BoxFuture, FutureExt};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};
fn song(id: &str, artist: &str, disc: u64, track: u64) -> Value {
    json!({"id":id,"title":format!("Song {id}"),"artist":artist,"album":"The College Dropout","duration":180,"discNumber":disc,"track":track})
}
fn album(id: &str, artist: &str) -> Value {
    json!({"id":id,"name":"The College Dropout","artist":artist,"year":2004,"song":[song(id,artist,1,1)]})
}
fn catalog(raw: Vec<Value>) -> Catalog {
    let mut c = Catalog {
        raw,
        ..Default::default()
    };
    c.reconcile();
    c
}
#[test]
fn featured_credits_group_without_rewriting_songs() {
    let a = album("a", "Kanye West");
    let b = album("b", "Kanye West feat. Jay-Z");
    let original = b["song"][0].clone();
    let c = catalog(vec![a, b]);
    assert_eq!(c.albums.len(), 1);
    assert_eq!(c.albums[0]["songCount"], 2);
    assert!(c.albums[0]["song"].as_array().unwrap().contains(&original));
    assert_eq!(c.sources(&c.albums[0]["id"].as_str().unwrap()).len(), 2);
}
#[test]
fn missing_year_or_artist_is_ambiguous() {
    let mut a = album("a", "");
    a.as_object_mut().unwrap().remove("year");
    let mut b = a.clone();
    b["id"] = json!("b");
    let c = catalog(vec![a, b]);
    assert_eq!(c.albums.len(), 2);
    assert_eq!(c.ambiguous.len(), 1);
}
#[test]
fn release_ids_override_varying_credits() {
    let mut a = album("a", "One");
    let mut b = album("b", "Two");
    a["releaseId"] = json!("37a5ae2a-995a-4c07-a080-8bb1947cf641");
    b["releaseId"] = a["releaseId"].clone();
    let c = catalog(vec![a, b]);
    assert_eq!(c.albums.len(), 1);
    assert_eq!(c.albums[0]["songCount"], 2);
}
#[test]
fn release_groups_do_not_merge_different_releases() {
    let mut a = album("a", "One");
    let mut b = album("b", "One");
    a["releaseId"] = json!("37a5ae2a-995a-4c07-a080-8bb1947cf641");
    b["releaseId"] = json!("47a5ae2a-995a-4c07-a080-8bb1947cf641");
    a["releaseGroupId"] = json!("57a5ae2a-995a-4c07-a080-8bb1947cf641");
    b["releaseGroupId"] = a["releaseGroupId"].clone();
    assert_eq!(catalog(vec![a, b]).albums.len(), 2);
}
#[test]
fn different_artist_year_and_edition_stay_separate() {
    let a = album("a", "One");
    let mut b = album("b", "One");
    b["edition"] = json!("Deluxe");
    let mut c = album("c", "One");
    c["year"] = json!(2010);
    let d = album("d", "Two");
    assert_eq!(catalog(vec![a, b, c, d]).albums.len(), 4);
}
#[test]
fn multidisc_sort_and_duplicate_ids() {
    let mut a = album("a", "One");
    a["song"] = json!([
        song("z", "One", 2, 2),
        song("c", "Guest", 1, 3),
        song("b", "One", 1, 2),
        song("a", "One", 1, 1),
        song("a", "One", 1, 1)
    ]);
    a["albumArtist"] = json!("One");
    let c = catalog(vec![a]);
    let ids = c.albums[0]["song"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| text(s, "id"))
        .collect::<Vec<_>>();
    assert_eq!(ids, vec!["a", "b", "c", "z"]);
}
#[test]
fn compilations_need_release_evidence() {
    let mut a = album("a", "Various Artists");
    a["isCompilation"] = json!(true);
    let mut b = album("b", "Various Artists");
    b["isCompilation"] = json!(true);
    let mut c = catalog(vec![a, b]);
    assert_eq!(c.albums.len(), 2);
    for a in &mut c.raw {
        a["releaseId"] = json!("37a5ae2a-995a-4c07-a080-8bb1947cf641");
    }
    c.reconcile();
    assert_eq!(c.albums.len(), 1);
}
#[test]
fn refresh_addition_reorder_and_anchor_removal_preserve_identity() {
    let mut c = catalog(vec![album("b", "One"), album("a", "One")]);
    let id = text(&c.albums[0], "id");
    c.raw.reverse();
    c.raw.push(album("c", "One"));
    c.reconcile();
    assert_eq!(text(&c.albums[0], "id"), id);
    c.raw.retain(|a| text(a, "id") != "a");
    c.reconcile();
    assert_eq!(text(&c.albums[0], "id"), id);
}
#[test]
fn merge_split_undo_persists_and_old_navigation_resolves() {
    let mut c = catalog(vec![album("a", "One"), album("b", "Two")]);
    let ids = c.albums.iter().map(|a| text(a, "id")).collect::<Vec<_>>();
    c.override_action("merge", ids.clone()).unwrap();
    assert_eq!(c.albums.len(), 1);
    for id in &ids {
        assert_eq!(c.album(id).unwrap()["songCount"], 2);
    }
    let merged = text(&c.albums[0], "id");
    c = serde_json::from_value(serde_json::to_value(c).unwrap()).unwrap();
    c.reconcile();
    assert_eq!(text(&c.albums[0], "id"), merged);
    c.override_action("split", vec![merged]).unwrap();
    assert_eq!(c.albums.len(), 2);
    c.override_action("undo", vec![]).unwrap();
    assert_eq!(c.albums.len(), 1);
    c.override_action("undo", vec![]).unwrap();
    assert_eq!(c.albums.len(), 2);
}
#[test]
fn search_finds_grouped_album_and_preserves_guest_credit() {
    let c = catalog(vec![album("a", "One"), album("b", "One feat. Guest")]);
    let data = c
        .call("search3", &vec![("query".into(), "Guest".into())])
        .unwrap();
    assert_eq!(data["searchResult3"]["song"][0]["id"], "b");
    assert_eq!(
        c.call("getAlbum", &vec![("id".into(), "a".into())])
            .unwrap()["album"]["songCount"],
        2
    );
}
#[test]
fn lrc_multiple_tags_order_offsets_duplicates_unicode_and_gaps() {
    let lines=parse_lrc("\u{feff}[ar:Artist]\n[00:03.00][00:01.50]日本語\n[00:02.00]\n[00:01.50]日本語\n[00:01.50]Second\n[offset:-500]\n[broken]ignored\n[99:99.0]invalid");
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0].time, 1.0);
    assert!(lines[0].text.contains("日本語"));
    assert!(lines[0].text.contains("Second"));
    assert_eq!(lines[1].text, "");
    assert_eq!(lines[2].time, 2.5);
    assert!(lines.iter().all(|l| l.words.is_none()));
}
#[test]
fn malformed_lrc_never_fabricates_timestamps() {
    assert!(parse_lrc("plain lyric\n[00:NaN]bad\n[00:60]bad\n[foo:bar]").is_empty());
    assert_eq!(parse_lrc("[offset:-5000]\n[00:01]A")[0].time, 0.0);
}
#[test]
fn lyric_matching_requires_recording_version_and_duration() {
    let s = json!({"title":"Song (Live)","artist":"Artist feat. Guest","album":"Album"});
    let base = json!({"trackName":"Song (Live)","artistName":"Artist","albumName":"Album","duration":180.0});
    assert!(matches(&s, 180.0, &base));
    let mut wrong = base.clone();
    wrong["trackName"] = json!("Song");
    assert!(!matches(&s, 180.0, &wrong));
    wrong = base.clone();
    wrong["duration"] = json!(210);
    assert!(!matches(&s, 180.0, &wrong));
    wrong = base.clone();
    wrong["albumName"] = json!("Other");
    assert!(!matches(&s, 180.0, &wrong));
    assert_ne!(recording_key(&s, 180.0), recording_key(&wrong, 210.0));
}
#[test]
fn synchronized_match_has_priority_over_plain() {
    let s = json!({"title":"Song","artist":"Artist","album":"Album"});
    let a = json!({"id":1,"trackName":"Song","artistName":"Artist","albumName":"Album","duration":180.0,"plainLyrics":"Plain"});
    let mut b = a.clone();
    b["id"] = json!(2);
    b["syncedLyrics"] = json!("[00:01]Synchronized");
    assert_eq!(best_match(&s, 180.0, &[a, b]).unwrap()["id"], 2);
}
#[test]
fn artist_matching_accepts_exact_alias_but_rejects_similar_names() {
    assert!(artist_matches(
        "Björk",
        &json!({"name":"Other","aliases":[{"name":"Björk"}]})
    ));
    assert!(!artist_matches(
        "Artist",
        &json!({"name":"Artist Tribute Band"})
    ));
}
#[test]
fn release_match_rejects_wrong_edition_artist_and_tracklist() {
    let a = album("a", "One");
    let mut r = json!({"title":"The College Dropout","date":"2004-02-10","artist-credit":[{"name":"One","artist":{"name":"One"}}],"media":[{"tracks":[{"title":"Song a"}]}]});
    assert!(release_matches(&a, &r, true));
    r["title"] = json!("The College Dropout (Deluxe)");
    assert!(!release_matches(&a, &r, true));
    r["title"] = a["name"].clone();
    r["media"][0]["tracks"][0]["title"] = json!("Different song");
    assert!(!release_matches(&a, &r, true));
}
#[test]
fn atomic_cache_round_trip_corruption_clear_and_scoping() {
    let root = tempfile::tempdir().unwrap();
    let cache = DiskCache::new(root.path().to_path_buf());
    let entry = Entry {
        value: json!({"text":"保存"}),
        fetched_at: 1,
        expires_at: 2,
        provider: "Test".into(),
        source: "https://example.test".into(),
    };
    cache.put("lyrics", "recording-1", &entry).unwrap();
    assert_eq!(
        DiskCache::new(root.path().to_path_buf())
            .get("lyrics", "recording-1")
            .unwrap()
            .value["text"],
        "保存"
    );
    assert!(cache.get("lyrics", "recording-2").is_none());
    std::fs::write(
        root.path().join("lyrics").join(hash("recording-1")),
        b"incomplete",
    )
    .unwrap();
    assert!(cache.get("lyrics", "recording-1").is_none());
    assert!(cache.clear("../").is_err());
    cache.clear("lyrics").unwrap();
    assert_eq!(cache.stats()["files"], 0);
}
struct Mock {
    replies: Mutex<VecDeque<Result<Reply, String>>>,
    calls: Mutex<usize>,
}
impl Mock {
    fn new(replies: Vec<Result<Reply, String>>) -> Arc<Self> {
        Arc::new(Self {
            replies: Mutex::new(replies.into()),
            calls: Mutex::new(0),
        })
    }
}
impl Transport for Mock {
    fn get(&self, _: url::Url) -> BoxFuture<'_, Result<Reply, String>> {
        async move {
            *self.calls.lock().unwrap() += 1;
            self.replies
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_else(|| Err("Offline".into()))
        }
        .boxed()
    }
}
fn reply(status: u16, value: Value) -> Result<Reply, String> {
    Ok(Reply {
        status,
        retry_after: 1,
        body: serde_json::to_vec(&value).unwrap(),
    })
}
fn url() -> url::Url {
    url::Url::parse("https://musicbrainz.org/ws/2/artist/test").unwrap()
}
#[tokio::test]
async fn provider_cache_dedup_and_persistence() {
    let root = tempfile::tempdir().unwrap();
    let mock = Mock::new(vec![reply(200, json!({"name":"Artist"}))]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    let (a, b) = tokio::join!(
        p.fetch("MusicBrainz", url(), "a", 3600, false),
        p.fetch("MusicBrainz", url(), "a", 3600, false)
    );
    assert_eq!(a.unwrap().value, b.unwrap().value);
    assert_eq!(*mock.calls.lock().unwrap(), 1);
    let p2 = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    assert!(p2
        .fetch("MusicBrainz", url(), "a", 3600, false)
        .await
        .is_ok());
    assert_eq!(*mock.calls.lock().unwrap(), 1);
}
#[tokio::test]
async fn provider_retries_rate_limit_and_uses_stale_offline() {
    let root = tempfile::tempdir().unwrap();
    let mock = Mock::new(vec![
        reply(429, Value::Null),
        reply(503, Value::Null),
        reply(200, json!({"ok":true})),
    ]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    assert_eq!(
        p.fetch("MusicBrainz", url(), "a", 0, false)
            .await
            .unwrap()
            .value["ok"],
        true
    );
    assert_eq!(*mock.calls.lock().unwrap(), 3);
    let cached = p.fetch("MusicBrainz", url(), "a", 0, true).await.unwrap();
    assert_eq!(cached.value["ok"], true);
    assert!(cached.expires_at <= now());
}
#[tokio::test]
async fn provider_errors_and_negative_cache_are_truthful() {
    let root = tempfile::tempdir().unwrap();
    let mock = Mock::new(vec![reply(401, Value::Null), reply(404, Value::Null)]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    assert!(p
        .fetch("Fanart.tv", url(), "bad", 3600, false)
        .await
        .is_err());
    assert!(p
        .fetch("MusicBrainz", url(), "missing", 3600, false)
        .await
        .unwrap()
        .value
        .is_null());
    assert!(p
        .fetch("MusicBrainz", url(), "missing", 3600, false)
        .await
        .unwrap()
        .value
        .is_null());
    assert_eq!(*mock.calls.lock().unwrap(), 2);
    assert!(p.artwork("http://127.0.0.1/private", false).await.is_err());
}
#[tokio::test]
async fn missing_artist_identifier_does_not_accept_ambiguous_search() {
    let root = tempfile::tempdir().unwrap();
    let mock = Mock::new(vec![reply(
        200,
        json!({"artists":[{"name":"Name","id":"37a5ae2a-995a-4c07-a080-8bb1947cf641"},{"name":"Name","id":"47a5ae2a-995a-4c07-a080-8bb1947cf641"}]}),
    )]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    let v = p
        .artist(&json!({"name":"Name"}), &Keys::default(), false)
        .await
        .unwrap();
    assert!(v.get("musicBrainzId").is_none());
    assert_eq!(*mock.calls.lock().unwrap(), 1);
}
#[tokio::test]
async fn actual_lyrics_are_parsed_cached_and_survive_offline() {
    let root = tempfile::tempdir().unwrap();
    let mock = Mock::new(vec![reply(
        200,
        json!({"id":9,"trackName":"Song","artistName":"Artist","albumName":"Album","duration":180,"syncedLyrics":"[00:01]Original test line\n[00:02]Second test line","plainLyrics":"Original test line\nSecond test line"}),
    )]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    let s = json!({"id":"track-1","title":"Song","artist":"Artist","album":"Album"});
    let v = p.lyrics(&s, 180.0, false).await.unwrap();
    assert_eq!(v["state"], "synchronized");
    assert_eq!(v["lines"][0]["time"], 1.0);
    let p2 = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    assert_eq!(
        p2.lyrics(&s, 180.0, false).await.unwrap()["lines"],
        v["lines"]
    );
    assert_eq!(*mock.calls.lock().unwrap(), 1);
}
#[test]
fn cache_eviction_is_bounded_and_atomic_failure_keeps_original() {
    let root = tempfile::tempdir().unwrap();
    let cache = DiskCache::limited(root.path().to_path_buf(), 650);
    let e = Entry {
        value: json!({"text":"x".repeat(250)}),
        provider: "Test".into(),
        source: "https://test".into(),
        fetched_at: 1,
        expires_at: 2,
    };
    cache.put("metadata", "one", &e).unwrap();
    cache.put("metadata", "two", &e).unwrap();
    assert!(cache.stats()["bytes"].as_u64().unwrap() <= 650);
    assert!(cache.get("metadata", "two").is_some());
    let path = root.path().join("atomic.json");
    atomic_json(&path, &json!({"ok":true}), 100).unwrap();
    assert!(atomic_json(&path, &json!({"text":"x".repeat(1000)}), 100).is_err());
    assert_eq!(read_json(&path, 100).unwrap()["ok"], true);
}
#[tokio::test]
async fn clearing_lyrics_also_clears_raw_provider_responses() {
    let root = tempfile::tempdir().unwrap();
    let mock = Mock::new(vec![
        reply(
            200,
            json!({"id":1,"trackName":"Song","artistName":"Artist","albumName":"Album","duration":180,"syncedLyrics":"[00:01]Old original line"}),
        ),
        reply(
            200,
            json!({"id":1,"trackName":"Song","artistName":"Artist","albumName":"Album","duration":180,"syncedLyrics":"[00:01]New original line"}),
        ),
    ]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    let song = json!({"title":"Song","artist":"Artist","album":"Album"});
    assert_eq!(
        p.lyrics(&song, 180.0, false).await.unwrap()["lines"][0]["text"],
        "Old original line"
    );
    p.cache.clear("lyrics").unwrap();
    assert_eq!(
        p.lyrics(&song, 180.0, false).await.unwrap()["lines"][0]["text"],
        "New original line"
    );
    assert_eq!(*mock.calls.lock().unwrap(), 2);
}
#[tokio::test]
async fn catalog_overrides_favorites_offsets_and_account_isolation_survive_restart() {
    use super::catalog::Library;
    use crate::navidrome::Navidrome;
    let root = tempfile::tempdir().unwrap();
    let api = Arc::new(Navidrome::new(root.path().join("server-cache")).unwrap());
    let service = Library::new(root.path().join("state"), api.clone()).unwrap();
    let mut a = album("a", "One");
    a["starred"] = json!("saved");
    a["song"][0]["starred"] = json!("saved");
    let b = album("b", "Two");
    let mut c = catalog(vec![a, b]);
    c.refreshed_at = now();
    let ids = c.albums.iter().map(|a| text(a, "id")).collect();
    *service.catalog("account-one").await.lock().await = c;
    service
        .override_action("account-one", "merge", ids)
        .await
        .unwrap();
    service
        .configure(Some(false), Some(&"a".repeat(32)), Some(1.2))
        .unwrap();
    let fresh = Library::new(root.path().join("state"), api).unwrap();
    let result = fresh
        .call("account-one", None, "getStarred2", &vec![])
        .await
        .unwrap();
    assert_eq!(result["starred2"]["album"].as_array().unwrap().len(), 1);
    assert_eq!(result["starred2"]["album"][0]["songCount"], 2);
    assert_eq!(result["starred2"]["song"][0]["id"], "a");
    assert_eq!(
        fresh.settings.lock().unwrap().offsets.get(&"a".repeat(32)),
        Some(&1.2)
    );
    assert!(!fresh.settings.lock().unwrap().automatic);
    assert!(fresh
        .call("account-two", None, "getAlbumList2", &vec![])
        .await
        .is_err());
    assert!(fresh
        .call(
            "account-one",
            None,
            "star",
            &vec![("albumId".into(), "a".into())]
        )
        .await
        .is_err());
    fresh
        .override_action("account-one", "undo", vec![])
        .await
        .unwrap();
    assert_eq!(fresh.status("account-one").await["albumCount"], 2);
}
#[tokio::test]
async fn incorrect_lyrics_version_never_becomes_a_success() {
    let root = tempfile::tempdir().unwrap();
    let wrong = json!({"id":1,"trackName":"Song","artistName":"Artist","albumName":"Album","duration":180,"syncedLyrics":"[00:01]Wrong version"});
    let mock = Mock::new(vec![reply(200, wrong.clone()), reply(200, json!([wrong]))]);
    let p = Providers::with_transport(root.path().to_path_buf(), mock, false);
    let value = p
        .lyrics(
            &json!({"title":"Song (Live)","artist":"Artist","album":"Album"}),
            180.0,
            false,
        )
        .await
        .unwrap();
    assert_eq!(value["state"], "unavailable");
    assert_eq!(value["lines"].as_array().unwrap().len(), 0);
}
#[tokio::test]
async fn native_index_and_favorites_translate_logical_ids_without_touching_song_ids() {
    use super::catalog::Library;
    use crate::navidrome::{Navidrome, Session};
    use axum::{
        extract::{Path, RawQuery, State},
        routing::get,
        Json, Router,
    };
    use std::future::IntoFuture;
    type Calls = Arc<Mutex<Vec<(String, Vec<(String, String)>)>>>;
    async fn handle(
        Path(endpoint): Path<String>,
        RawQuery(query): RawQuery,
        State(calls): State<Calls>,
    ) -> Json<Value> {
        let endpoint = endpoint.trim_end_matches(".view").to_string();
        let params = url::form_urlencoded::parse(query.as_deref().unwrap_or("").as_bytes())
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .filter(|(k, _)| ["id", "albumId", "type", "offset"].contains(&k.as_str()))
            .collect::<Vec<_>>();
        calls
            .lock()
            .unwrap()
            .push((endpoint.clone(), params.clone()));
        let param = |k: &str| {
            params
                .iter()
                .find(|(key, _)| key == k)
                .map(|(_, v)| v.as_str())
                .unwrap_or("")
        };
        let mut response = match endpoint.as_str() {
            "getArtist" => {
                json!({"artist":{"id":"artist","name":"One","musicBrainzId":"37a5ae2a-995a-4c07-a080-8bb1947cf641"}})
            }
            "getAlbumList2" => {
                json!({"albumList2":{"album":if param("offset")=="0"{vec![json!({"id":"a"}),json!({"id":"b"})]}else{vec![]}}})
            }
            "getArtists" => {
                json!({"artists":{"index":[{"artist":[{"id":"artist","name":"One","albumCount":2}]}]}})
            }
            "getAlbum" => {
                let mut a = album(
                    param("id"),
                    if param("id") == "a" {
                        "One"
                    } else {
                        "One feat. Guest"
                    },
                );
                a["albumArtist"] = json!("One");
                a["artistId"] = json!("artist");
                a["song"][0]["id"] = json!(format!("song-{}", param("id")));
                json!({"album":a})
            }
            _ => json!({}),
        };
        response["status"] = json!("ok");
        Json(json!({"subsonic-response":response}))
    }
    let calls: Calls = Arc::new(Mutex::new(Vec::new()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(
        axum::serve(
            listener,
            Router::new()
                .route("/rest/{endpoint}", get(handle))
                .with_state(calls.clone()),
        )
        .into_future(),
    );
    let root = tempfile::tempdir().unwrap();
    let api = Arc::new(Navidrome::new(root.path().join("http-cache")).unwrap());
    let session = Session::new(
        &format!("http://{addr}"),
        "test-user",
        "test-password".into(),
    )
    .unwrap();
    *api.session.write().await = Some(session.clone());
    let mut service = Library::new(root.path().join("state"), api).unwrap();
    let provider = Mock::new(vec![
        reply(
            200,
            json!({"id":"37a5ae2a-995a-4c07-a080-8bb1947cf641","name":"One"}),
        ),
        reply(404, Value::Null),
    ]);
    Arc::get_mut(&mut service).unwrap().providers =
        Providers::with_transport(root.path().join("enrichment"), provider.clone(), false);
    let data = service
        .call(
            &session.namespace(),
            Some(session.clone()),
            "getAlbumList2",
            &vec![("type".into(), "newest".into())],
        )
        .await
        .unwrap();
    let albums = data["albumList2"]["album"].as_array().unwrap();
    assert_eq!(albums.len(), 1);
    assert_eq!(albums[0]["songCount"], 2);
    let logical = text(&albums[0], "id");
    let artists = service
        .call(
            &session.namespace(),
            Some(session.clone()),
            "getArtists",
            &vec![],
        )
        .await
        .unwrap();
    assert_eq!(artists["artists"]["index"][0]["artist"][0]["albumCount"], 1);
    let details = service
        .call(
            &session.namespace(),
            Some(session.clone()),
            "getAlbum",
            &vec![("id".into(), logical.clone())],
        )
        .await
        .unwrap();
    assert_eq!(details["album"]["song"][0]["id"], "song-a");
    assert_eq!(details["album"]["song"][1]["artist"], "One feat. Guest");
    service
        .call(
            &session.namespace(),
            Some(session.clone()),
            "star",
            &vec![("albumId".into(), logical)],
        )
        .await
        .unwrap();
    let enriched = service
        .artist(&session.namespace(), "artist", &Keys::default(), false)
        .await
        .unwrap();
    assert_eq!(enriched["state"], "matched");
    assert_eq!(
        enriched["musicBrainzId"],
        "37a5ae2a-995a-4c07-a080-8bb1947cf641"
    );
    assert_eq!(*provider.calls.lock().unwrap(), 2);
    let recorded = calls.lock().unwrap();
    assert!(recorded.iter().any(|(e, _)| e == "getArtist"));
    let sent = &recorded.iter().find(|(e, _)| e == "star").unwrap().1;
    assert!(sent.contains(&("albumId".into(), "a".into())));
    assert!(sent.contains(&("albumId".into(), "b".into())));
    assert!(!sent.iter().any(|(_, v)| v.starts_with("la:")));
    drop(recorded);
    server.abort();
}
#[test]
fn explicit_edition_is_not_matched_to_an_unmarked_standard_release() {
    let mut a = album("a", "One");
    a["edition"] = json!("Deluxe");
    let mut r = json!({"title":"The College Dropout","date":"2004-02-10","artist-credit":[{"name":"One"}],"media":[{"position":1,"tracks":[{"position":1,"title":"Song a"}]}]});
    assert!(!release_matches(&a, &r, true));
    r["disambiguation"] = json!("Deluxe");
    assert!(release_matches(&a, &r, true));
    r["media"][0]["position"] = json!(2);
    assert!(!release_matches(&a, &r, true));
}

#[tokio::test]
async fn artwork_is_decoded_locally_and_failed_refresh_preserves_cached_image() {
    let root = tempfile::tempdir().unwrap();
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(8, 8)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let mock = Mock::new(vec![
        Ok(Reply {
            status: 200,
            retry_after: 0,
            body: png.into_inner(),
        }),
        Err("Offline".into()),
    ]);
    let providers = Providers::with_transport(root.path().to_path_buf(), mock.clone(), false);
    let url = "https://assets.fanart.tv/fanart/music/test.jpg";
    let path = providers.artwork(url, false).await.unwrap();
    assert!(path.ends_with(".jpg"));
    let bytes = std::fs::read(&path).unwrap();
    assert_eq!(&bytes[..2], &[0xff, 0xd8]);
    assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 8);
    assert_eq!(providers.artwork(url, true).await.unwrap(), path);
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
    assert_eq!(*mock.calls.lock().unwrap(), 2);
}

#[test]
fn changed_source_tags_invalidate_cached_release_identity_but_favorites_do_not() {
    let original = album("a", "One");
    let mut verified = original.clone();
    verified["musicBrainzReleaseId"] = json!("37a5ae2a-995a-4c07-a080-8bb1947cf641");
    let mut refreshed = original.clone();
    refreshed["starred"] = json!("saved");
    copy_verified_identity(&verified, &mut refreshed);
    assert_eq!(
        refreshed["musicBrainzReleaseId"],
        verified["musicBrainzReleaseId"]
    );
    for field in ["name", "edition", "musicBrainzId"] {
        let mut changed = original.clone();
        changed[field] = json!("Changed source metadata");
        copy_verified_identity(&verified, &mut changed);
        assert!(changed.get("musicBrainzReleaseId").is_none());
        assert_ne!(source_fingerprint(&original), source_fingerprint(&changed));
    }
    let mut changed = original.clone();
    changed["song"][0]["title"] = json!("A different recording");
    copy_verified_identity(&verified, &mut changed);
    assert!(changed.get("musicBrainzReleaseId").is_none());
}

#[test]
fn verified_release_infers_album_artist_without_rewriting_guest_track_credits() {
    let mut source = album("a", "Guest Performer");
    source["releaseId"] = json!("37a5ae2a-995a-4c07-a080-8bb1947cf641");
    let mut c = catalog(vec![source.clone()]);
    let release = json!({"id":"37a5ae2a-995a-4c07-a080-8bb1947cf641","title":"The College Dropout","date":"2004-02-10","artist-credit":[{"name":"One"}],"media":[{"position":1,"tracks":[{"position":1,"title":"Song a"}]}]});
    assert!(release_matches(&c.albums[0], &release, true));
    let mut without_id = c.albums[0].clone();
    without_id.as_object_mut().unwrap().remove("releaseId");
    assert!(!release_matches(&without_id, &release, true));
    c.raw[0]["enrichedAlbumArtist"] = json!("One");
    c.reconcile();
    assert_eq!(c.albums[0]["artist"], "One");
    assert_eq!(c.albums[0]["song"][0]["artist"], "Guest Performer");
    copy_verified_identity(&c.raw[0], &mut source);
    assert_eq!(source["enrichedAlbumArtist"], "One");
}
