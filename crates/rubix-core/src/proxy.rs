use crate::navidrome::{check_status, Navidrome, Params};
use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::Response,
    routing::get,
    Router,
};
use futures_util::{stream, StreamExt, TryStreamExt};
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::RwLock};
use uuid::Uuid;

#[derive(Clone)]
struct BridgeState {
    navidrome: Arc<Navidrome>,
    capability: Arc<RwLock<String>>,
    host: String,
    deliveries: Arc<RwLock<HashMap<String, crate::media_info::DeliveryInfo>>>,
}

pub struct ProxyHandle {
    port: u16,
    capability: Arc<RwLock<String>>,
    deliveries: Arc<RwLock<HashMap<String, crate::media_info::DeliveryInfo>>>,
}

impl ProxyHandle {
    pub async fn base_url(&self) -> String {
        format!(
            "http://127.0.0.1:{}/{}",
            self.port,
            self.capability.read().await
        )
    }
    pub async fn rotate(&self) {
        *self.capability.write().await = Uuid::new_v4().simple().to_string();
        self.deliveries.write().await.clear();
    }
    pub async fn info(&self, id: &str, quality: &str) -> Option<crate::media_info::DeliveryInfo> {
        self.deliveries
            .read()
            .await
            .get(&format!("{}:{quality}:{id}", self.capability.read().await))
            .cloned()
    }
}

pub async fn start(navidrome: Arc<Navidrome>) -> Result<ProxyHandle, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Cannot start the local audio bridge.")?;
    let port = listener
        .local_addr()
        .map_err(|_| "Cannot read the local audio port.")?
        .port();
    let capability = Arc::new(RwLock::new(Uuid::new_v4().simple().to_string()));
    let deliveries = Arc::new(RwLock::new(HashMap::new()));
    let state = BridgeState {
        navidrome,
        capability: capability.clone(),
        host: format!("127.0.0.1:{port}"),
        deliveries: deliveries.clone(),
    };
    let router = Router::new()
        .route(
            "/{cap}/{kind}/{id}",
            get(media).head(media).options(preflight),
        )
        .with_state(state);
    tokio::spawn(async move {
        // The bridge is process-local and exits with the application. No request URLs are logged.
        let _ = axum::serve(listener, router).await;
    });
    Ok(ProxyHandle {
        port,
        capability,
        deliveries,
    })
}

async fn preflight(
    State(state): State<BridgeState>,
    Path((cap, kind, _id)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    if cap != *state.capability.read().await || !["cover", "stream"].contains(&kind.as_str()) {
        return Err(StatusCode::NOT_FOUND);
    }
    if headers.get(header::HOST).and_then(|h| h.to_str().ok()) != Some(state.host.as_str()) {
        return Err(StatusCode::FORBIDDEN);
    }
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|h| h.to_str().ok())
        .filter(|o| allowed_origin(o))
        .ok_or(StatusCode::FORBIDDEN)?;
    let mut response = build_response(
        StatusCode::NO_CONTENT,
        "text/plain",
        Body::empty(),
        Some(origin),
    )?;
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Range, If-Range"),
    );
    Ok(response)
}

#[derive(Deserialize)]
struct Options {
    quality: Option<String>,
    size: Option<u32>,
    revision: Option<u64>,
}

fn allowed_origin(origin: &str) -> bool {
    matches!(
        origin,
        "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
    ) || (cfg!(debug_assertions)
        && matches!(origin, "http://127.0.0.1:1420" | "http://localhost:1420"))
}

async fn media(
    State(state): State<BridgeState>,
    Path((cap, kind, id)): Path<(String, String, String)>,
    Query(options): Query<Options>,
    method: Method,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    if cap != *state.capability.read().await || id.len() > 1024 {
        return Err(StatusCode::NOT_FOUND);
    }
    if headers.get(header::HOST).and_then(|h| h.to_str().ok()) != Some(state.host.as_str()) {
        return Err(StatusCode::FORBIDDEN);
    }
    let origin = headers.get(header::ORIGIN).and_then(|h| h.to_str().ok());
    if origin.is_some_and(|o| !allowed_origin(o)) {
        return Err(StatusCode::FORBIDDEN);
    }
    let session = state
        .navidrome
        .current()
        .await
        .map_err(|_| StatusCode::UNAUTHORIZED)?;
    let mut params: Params = vec![("id".into(), id.clone())];
    let endpoint = match kind.as_str() {
        "cover" => {
            params.push((
                "size".into(),
                options.size.unwrap_or(600).clamp(64, 1200).to_string(),
            ));
            "getCoverArt"
        }
        "stream" => {
            match options.quality.as_deref().unwrap_or("original") {
                "original" => params.push(("format".into(), "raw".into())),
                bitrate @ ("320" | "192" | "128") => {
                    params.push(("maxBitRate".into(), bitrate.into()));
                    params.push(("format".into(), "mp3".into()));
                }
                _ => return Err(StatusCode::BAD_REQUEST),
            }
            "stream"
        }
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let cache_key = format!(
        "{:x}",
        md5::compute(format!(
            "{}:{id}:{}",
            session.namespace(),
            options.size.unwrap_or(600).clamp(64, 1200)
        ))
    );
    let cache_path = state.navidrome.cache_root.join("artwork").join(&cache_key);
    let cache_generation = state.navidrome.cache_generation();
    if kind == "cover" {
        let _read = state.navidrome.cache_io.read().await;
        if let (Ok(bytes), Ok(meta)) = (
            tokio::fs::read(&cache_path).await,
            tokio::fs::read(&cache_path.with_extension("mime")).await,
        ) {
            if let Ok(meta) = serde_json::from_slice::<serde_json::Value>(&meta) {
                if meta["revision"].as_u64() == Some(options.revision.unwrap_or(0)) {
                    if let Some(mime) = meta["mime"].as_str().filter(|v| v.starts_with("image/")) {
                        crate::diagnostics::event("cover-cache", serde_json::json!({"hit":true}));
                        return build_response(
                            StatusCode::OK,
                            mime,
                            if method == Method::HEAD {
                                Body::empty()
                            } else {
                                Body::from(bytes)
                            },
                            origin,
                        );
                    }
                }
            }
        }
        crate::diagnostics::event("cover-cache", serde_json::json!({"hit":false}));
    }
    let url = session
        .request_url(endpoint, &params)
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    let mut request = state.navidrome.client.request(method.clone(), url);
    if kind == "cover" {
        request = request.timeout(Duration::from_secs(25));
    }
    if let Some(range) = headers.get(header::RANGE) {
        request = request.header(header::RANGE, range);
    }
    if let Some(if_range) = headers.get(header::IF_RANGE) {
        request = request.header(header::IF_RANGE, if_range);
    }
    let upstream = request.send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
    check_status(&upstream).map_err(|_| StatusCode::BAD_GATEWAY)?;
    let status = upstream.status();
    let upstream_headers = upstream.headers().clone();
    let mime = upstream_headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    // Subsonic may report an API error in a 200 JSON/XML body instead of an HTTP error.
    if kind == "stream" && (mime.contains("json") || mime.contains("xml") || mime.contains("html"))
    {
        return Err(StatusCode::BAD_GATEWAY);
    }
    let body = if method == Method::HEAD {
        Body::empty()
    } else if kind == "cover" {
        if !mime.starts_with("image/")
            || upstream
                .content_length()
                .is_some_and(|n| n > 12 * 1024 * 1024)
        {
            return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
        }
        let bytes = upstream
            .bytes()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if bytes.len() > 12 * 1024 * 1024 {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        // A cache clear can finish while the upstream response is arriving.
        // Serialize the image+MIME pair and discard writes from its old generation.
        let _write = state.navidrome.cache_io.write().await;
        if cache_generation == state.navidrome.cache_generation() {
            let write = async {
                if let Some(parent) = cache_path.parent() {
                    tokio::fs::create_dir_all(parent).await?;
                }
                tokio::fs::write(&cache_path, &bytes).await?;
                let meta = serde_json::to_vec(
                    &serde_json::json!({"mime":mime,"revision":options.revision.unwrap_or(0)}),
                )
                .map_err(std::io::Error::other)?;
                tokio::fs::write(cache_path.with_extension("mime"), meta).await
            }
            .await;
            if let Err(error) = write {
                crate::diagnostics::event(
                    "cover-cache-write-error",
                    serde_json::json!({"kind":format!("{:?}",error.kind()),"error":error.to_string()}),
                );
            }
        }
        Body::from(bytes)
    } else {
        // Backpressure is preserved: no whole-track download or credential-bearing URL reaches JavaScript.
        let quality = options.quality.as_deref().unwrap_or("original");
        let key = format!("{cap}:{quality}:{id}");
        let mut info = state
            .deliveries
            .read()
            .await
            .get(&key)
            .filter(|old| old.content_type == mime)
            .cloned()
            .unwrap_or_default();
        info.track_id = id.clone();
        info.request_quality = quality.into();
        info.content_type = mime.clone();
        let mut remaining = upstream.bytes_stream();
        let mut chunks = Vec::new();
        let mut prefix = Vec::new();
        // Inspect a bounded prefix, then replay every byte unchanged. Seeking into a file
        // reuses any previously observed header facts instead of guessing from midstream data.
        let starts_at_zero = headers
            .get(header::RANGE)
            .and_then(|h| h.to_str().ok())
            .is_none_or(|r| r.starts_with("bytes=0-"));
        if starts_at_zero {
            while prefix.len() < 65536 && info.codec.is_none() {
                match remaining.next().await {
                    Some(Ok(chunk)) => {
                        prefix.extend_from_slice(&chunk[..chunk.len().min(65536 - prefix.len())]);
                        chunks.push(chunk);
                        crate::media_info::inspect_prefix(&prefix, &mut info);
                    }
                    Some(Err(_)) => return Err(StatusCode::BAD_GATEWAY),
                    None => break,
                }
            }
        }
        {
            let mut deliveries = state.deliveries.write().await;
            if deliveries.len() >= 128 {
                deliveries.clear();
            }
            deliveries.insert(key, info);
        }
        let buffered = stream::iter(chunks.into_iter().map(Ok::<_, std::io::Error>));
        Body::from_stream(
            buffered
                .chain(remaining.map_err(|_| std::io::Error::other("Audio stream interrupted"))),
        )
    };
    let mut response = build_response(status, &mime, body, origin)?;
    for key in [
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        if let Some(value) = upstream_headers.get(&key) {
            response.headers_mut().insert(key, value.clone());
        }
    }
    Ok(response)
}

fn build_response(
    status: StatusCode,
    mime: &str,
    body: Body,
    origin: Option<&str>,
) -> Result<Response, StatusCode> {
    let mut response = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(body)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    if let Some(origin) = origin {
        response.headers_mut().insert(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_str(origin).map_err(|_| StatusCode::FORBIDDEN)?,
        );
        response
            .headers_mut()
            .insert(header::VARY, HeaderValue::from_static("Origin"));
        response.headers_mut().insert(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            HeaderValue::from_static("Content-Type, Content-Length, Content-Range, Accept-Ranges"),
        );
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::navidrome::Session;
    use axum::{extract::Query, Json};
    use serde_json::json;
    use std::collections::HashMap;

    #[tokio::test]
    async fn real_http_bridge_authenticates_and_forwards_ranges_without_leaking_credentials() {
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = upstream.local_addr().unwrap();
        let router = Router::new()
            .route(
                "/rest/ping.view",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    assert_eq!(q.get("u").unwrap(), "tester");
                    assert_eq!(
                        q.get("t").unwrap(),
                        &crate::navidrome::token("private-password", q.get("s").unwrap())
                    );
                    assert!(!q.contains_key("p"));
                    Json(json!({"subsonic-response":{"status":"ok","version":"1.16.1"}}))
                }),
            )
            .route(
                "/rest/stream.view",
                get(
                    |Query(q): Query<HashMap<String, String>>, headers: HeaderMap| async move {
                        assert_eq!(q.get("format").unwrap(), "raw");
                        assert_eq!(headers.get(header::RANGE).unwrap(), "bytes=2-5");
                        Response::builder()
                            .status(206)
                            .header(header::CONTENT_TYPE, "audio/flac")
                            .header(header::CONTENT_RANGE, "bytes 2-5/8")
                            .header(header::ACCEPT_RANGES, "bytes")
                            .body(Body::from("AC12"))
                            .unwrap()
                    },
                ),
            );
        let task = tokio::spawn(async move {
            axum::serve(upstream, router).await.unwrap();
        });
        let temp = tempfile::tempdir().unwrap();
        let api = Arc::new(Navidrome::new(temp.path().join("cache")).unwrap());
        let session = Session::new(
            &format!("http://{addr}"),
            "tester",
            "private-password".into(),
        )
        .unwrap();
        api.json_with(&session, "ping", &vec![]).await.unwrap();
        *api.session.write().await = Some(session);
        let bridge = start(api).await.unwrap();
        let url = format!("{}/stream/song-1", bridge.base_url().await);
        assert!(!url.contains("tester"));
        assert!(!url.contains("private-password"));
        let res = Client::new()
            .get(&url)
            .header(header::RANGE, "bytes=2-5")
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 206);
        assert_eq!(
            res.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes 2-5/8"
        );
        assert_eq!(res.text().await.unwrap(), "AC12");
        let blocked = Client::new()
            .get(&url)
            .header(header::ORIGIN, "https://untrusted.example")
            .send()
            .await
            .unwrap();
        assert_eq!(blocked.status(), 403);
        bridge.rotate().await;
        assert_eq!(Client::new().get(url).send().await.unwrap().status(), 404);
        task.abort();
    }
    use reqwest::Client;

    #[tokio::test]
    async fn cors_safe_audio_replays_real_files_and_reports_delivered_headers() {
        const FLAC: &[u8] = include_bytes!("../../../e2e/fixtures/tone.flac");
        const MP3: &[u8] = include_bytes!("../../../e2e/fixtures/tone.mp3");
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = upstream.local_addr().unwrap();
        let router = Router::new().route(
            "/rest/stream.view",
            get(
                |Query(q): Query<HashMap<String, String>>, headers: HeaderMap| async move {
                    assert_eq!(q.get("u").unwrap(), "tester");
                    assert!(!q.contains_key("p"));
                    let mp3 = q.get("format").unwrap() == "mp3";
                    if mp3 {
                        assert_eq!(q.get("maxBitRate").unwrap(), "320");
                    }
                    let (data, mime) = if mp3 {
                        (MP3, "audio/mpeg")
                    } else {
                        (FLAC, "audio/flac")
                    };
                    let range = headers.contains_key(header::RANGE);
                    let start = if range { 100 } else { 0 };
                    let midpoint = start + (data.len() - start) / 2;
                    let chunks = vec![
                        Ok::<_, std::io::Error>(axum::body::Bytes::from_static(
                            &data[start..midpoint],
                        )),
                        Ok(axum::body::Bytes::from_static(&data[midpoint..])),
                    ];
                    let mut response = Response::builder()
                        .status(if range { 206 } else { 200 })
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::ACCEPT_RANGES, "bytes");
                    if range {
                        response = response.header(
                            header::CONTENT_RANGE,
                            format!("bytes {start}-{}/{}", data.len() - 1, data.len()),
                        );
                    }
                    response
                        .body(Body::from_stream(stream::iter(chunks)))
                        .unwrap()
                },
            ),
        );
        let server = tokio::spawn(async move {
            axum::serve(upstream, router).await.unwrap();
        });
        let directory = tempfile::tempdir().unwrap();
        let navidrome = Arc::new(Navidrome::new(directory.path().join("cache")).unwrap());
        *navidrome.session.write().await =
            Some(Session::new(&format!("http://{address}"), "tester", "secret".into()).unwrap());
        let bridge = start(navidrome).await.unwrap();
        let url = format!("{}/stream/test", bridge.base_url().await);
        let client = Client::new();
        let origin = "http://tauri.localhost";
        let preflight = client
            .request(Method::OPTIONS, &url)
            .header(header::ORIGIN, origin)
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
            .header(header::ACCESS_CONTROL_REQUEST_HEADERS, "range,if-range")
            .send()
            .await
            .unwrap();
        assert_eq!(preflight.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            preflight.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            origin
        );
        assert_eq!(
            preflight.headers()[header::ACCESS_CONTROL_ALLOW_HEADERS],
            "Range, If-Range"
        );
        let denied = client
            .request(Method::OPTIONS, &url)
            .header(header::ORIGIN, "https://untrusted.example")
            .send()
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);

        let response = client
            .get(&url)
            .header(header::ORIGIN, origin)
            .send()
            .await
            .unwrap();
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            origin
        );
        assert_eq!(response.bytes().await.unwrap().as_ref(), FLAC);
        let original = bridge.info("test", "original").await.unwrap();
        assert_eq!(original.codec.as_deref(), Some("FLAC"));
        assert_eq!(original.sample_rate, Some(48000));
        assert_eq!(original.bit_depth, Some(16));
        assert_eq!(original.channels, Some(2));
        assert!(original
            .duration
            .is_some_and(|seconds| (seconds - 12.0).abs() < 0.01));
        let seek = client
            .get(&url)
            .header(header::ORIGIN, origin)
            .header(header::RANGE, "bytes=100-")
            .send()
            .await
            .unwrap();
        assert_eq!(seek.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(seek.bytes().await.unwrap().as_ref(), &FLAC[100..]);
        assert_eq!(
            bridge.info("test", "original").await.unwrap().sample_rate,
            Some(48000)
        );

        let transcoded = client
            .get(format!("{url}?quality=320"))
            .header(header::ORIGIN, origin)
            .send()
            .await
            .unwrap();
        assert_eq!(transcoded.bytes().await.unwrap().as_ref(), MP3);
        let delivered = bridge.info("test", "320").await.unwrap();
        assert_eq!(delivered.codec.as_deref(), Some("MP3"));
        assert_eq!(delivered.sample_rate, Some(44100));
        assert_eq!(delivered.frame_bitrate, Some(128)); // Actual header, despite a 320 kbps request.
        assert_eq!(delivered.bit_depth, None);
        bridge.rotate().await;
        assert!(bridge.info("test", "original").await.is_none());
        assert_eq!(
            client.get(url).send().await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        server.abort();
    }
}
