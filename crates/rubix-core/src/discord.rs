//! Documented Discord desktop IPC only. No HTTP, OAuth, server URLs, or artwork paths.
use crate::experience::DiscordPreferences;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, WriteHalf},
    sync::{mpsc, watch, RwLock},
    task::JoinHandle,
    time::timeout,
};
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Presence {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    #[serde(default)]
    pub status: String,
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    pub speed: f64,
}
impl Presence {
    pub fn validate(&self) -> Result<(), String> {
        if [&self.title, &self.artist, &self.album]
            .iter()
            .any(|s| s.as_ref().is_some_and(|s| s.len() > 4096))
            || ![self.position, self.duration, self.speed]
                .iter()
                .all(|n| n.is_finite())
            || !["", "playing", "paused", "loading"].contains(&self.status.as_str())
            || self.position < 0.0
            || self.duration < 0.0
            || !(0.5..=1.5).contains(&self.speed)
        {
            return Err("Invalid playback presence.".into());
        }
        Ok(())
    }
}
fn text(value: &Option<String>) -> Option<String> {
    value
        .as_ref()
        .map(|s| s.trim())
        .filter(|s| {
            !s.is_empty()
                && !s.contains("://")
                && !s.contains('\\')
                && !s.starts_with('/')
                && !s.contains(".ts.net")
                && !s.contains(".local")
                && !s.split_whitespace().any(|word| {
                    word.trim_matches(['(', ')', ','])
                        .parse::<std::net::IpAddr>()
                        .is_ok()
                })
        })
        .map(|s| s.chars().filter(|c| !c.is_control()).take(128).collect())
}
/// RPC timestamps use Unix seconds. Account for real playback speed and time queued locally.
pub fn activity(
    p: Option<&Presence>,
    settings: &DiscordPreferences,
    now: u64,
    queued_seconds: f64,
) -> Value {
    let Some(p) = p else { return Value::Null };
    let mut a = json!({"type":2});
    if let Some(title) = text(&p.title) {
        a["details"] = json!(title);
    }
    let mut state = Vec::new();
    if let Some(artist) = text(&p.artist) {
        state.push(artist);
    }
    if let Some(album) = text(&p.album) {
        state.push(album);
    }
    if !p.playing {
        state.push(if p.status == "loading" {
            "Buffering".into()
        } else {
            "Paused".into()
        });
    }
    if !state.is_empty() {
        a["state"] = json!(state.join(" · ").chars().take(128).collect::<String>());
    }
    if !settings.icon_asset.is_empty() {
        a["assets"] = json!({"large_image":settings.icon_asset,"large_text":"Rubix Player"});
    }
    if p.playing && p.duration > 0.0 {
        let position = (p.position + queued_seconds * p.speed).min(p.duration);
        let start = now.saturating_sub((position / p.speed).round() as u64);
        a["timestamps"] = json!({"start":start,"end":start+(p.duration/p.speed).round() as u64});
    }
    a
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: String,
    pub detail: String,
}
#[derive(Clone)]
struct Desired {
    settings: DiscordPreferences,
    presence: Option<Presence>,
    received: u64,
    stop: bool,
}
#[derive(Clone)]
pub struct DiscordHandle {
    desired: watch::Sender<Desired>,
    status: Arc<RwLock<Status>>,
    finished: watch::Receiver<bool>,
}
impl DiscordHandle {
    pub fn start(settings: DiscordPreferences) -> Self {
        let (tx, rx) = watch::channel(Desired {
            settings,
            presence: None,
            received: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            stop: false,
        });
        let (done, finished) = watch::channel(false);
        let status = Arc::new(RwLock::new(Status {
            state: "off".into(),
            detail: "Off".into(),
        }));
        tokio::spawn(worker(rx, status.clone(), done));
        Self {
            desired: tx,
            status,
            finished,
        }
    }
    pub fn configure(&self, settings: DiscordPreferences) {
        self.desired.send_modify(|s| s.settings = settings);
    }
    pub fn update(&self, presence: Option<Presence>) -> Result<(), String> {
        if let Some(p) = &presence {
            p.validate()?;
        }
        self.desired.send_modify(|s| {
            s.presence = presence;
            s.received = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
        });
        Ok(())
    }
    pub async fn status(&self) -> Status {
        self.status.read().await.clone()
    }
    pub async fn shutdown(&self) {
        self.desired.send_modify(|s| {
            s.presence = None;
            s.stop = true;
        });
        let mut done = self.finished.clone();
        let _ = timeout(Duration::from_millis(800), done.wait_for(|done| *done)).await;
    }
}
#[derive(Debug)]
struct Frame {
    op: u32,
    body: Value,
}
async fn read_frame<T: AsyncRead + Unpin>(reader: &mut T) -> Result<Frame, String> {
    let mut header = [0u8; 8];
    reader
        .read_exact(&mut header)
        .await
        .map_err(|_| "Discord disconnected.")?;
    let op = u32::from_le_bytes(header[..4].try_into().unwrap());
    let size = u32::from_le_bytes(header[4..].try_into().unwrap()) as usize;
    if size > 64 * 1024 {
        return Err("Discord frame is too large.".into());
    }
    let mut bytes = vec![0; size];
    reader
        .read_exact(&mut bytes)
        .await
        .map_err(|_| "Discord disconnected.")?;
    let body = serde_json::from_slice(&bytes).map_err(|_| "Invalid Discord response.")?;
    Ok(Frame { op, body })
}
async fn write_frame<T: AsyncWrite + Unpin>(
    writer: &mut T,
    op: u32,
    body: &Value,
) -> Result<(), String> {
    let data = serde_json::to_vec(body).map_err(|_| "Cannot encode presence.")?;
    let mut bytes = Vec::with_capacity(data.len() + 8);
    bytes.extend(op.to_le_bytes());
    bytes.extend((data.len() as u32).to_le_bytes());
    bytes.extend(data);
    timeout(Duration::from_secs(1), writer.write_all(&bytes))
        .await
        .map_err(|_| "Discord is not responding.")?
        .map_err(|_| "Discord disconnected.".into())
}
struct Connection<T: AsyncWrite + Unpin> {
    writer: WriteHalf<T>,
    frames: mpsc::Receiver<Result<Frame, String>>,
    reader: JoinHandle<()>,
    pong_pending: bool,
}
impl<T: AsyncRead + AsyncWrite + Unpin + Send + 'static> Connection<T> {
    async fn new(stream: T, id: &str) -> Result<Self, String> {
        let (mut read, writer) = tokio::io::split(stream);
        let (tx, frames) = mpsc::channel(8);
        let reader = tokio::spawn(async move {
            loop {
                let frame = read_frame(&mut read).await;
                let stop = frame.is_err();
                if tx.send(frame).await.is_err() || stop {
                    break;
                }
            }
        });
        let mut connection = Self {
            writer,
            frames,
            reader,
            pong_pending: false,
        };
        write_frame(&mut connection.writer, 0, &json!({"v":1,"client_id":id})).await?;
        let frame = timeout(Duration::from_secs(2), connection.frames.recv())
            .await
            .map_err(|_| "Discord handshake timed out.")?
            .ok_or("Discord disconnected.")??;
        if frame.op != 1 || frame.body["evt"] != "READY" {
            return Err("Discord rejected the application ID.".into());
        }
        Ok(connection)
    }
    async fn command(&mut self, activity: Value) -> Result<(), String> {
        let nonce = uuid::Uuid::new_v4().to_string();
        write_frame(&mut self.writer,1,&json!({"cmd":"SET_ACTIVITY","args":{"pid":std::process::id(),"activity":activity},"nonce":nonce})).await?;
        timeout(Duration::from_secs(2),async{loop {let frame=self.frames.recv().await.ok_or("Discord disconnected.")??;match frame.op {4=>{self.pong_pending=false;},2=>return Err("Discord disconnected.".into()),3=>{write_frame(&mut self.writer,4,&frame.body).await?;},_=>{if frame.body["nonce"]==nonce {if frame.body["evt"]=="ERROR"{return Err("Discord rejected the presence update. Check the application ID and asset key.".into());}return Ok(());}}}}}).await.map_err(|_|"Discord did not acknowledge the presence update.".to_string())?
    }
    async fn clear(&mut self) {
        let _ = timeout(Duration::from_millis(350), self.command(Value::Null)).await;
        let _ = write_frame(&mut self.writer, 2, &json!({})).await;
    }
}
impl<T: AsyncWrite + Unpin> Drop for Connection<T> {
    fn drop(&mut self) {
        self.reader.abort();
    }
}
#[cfg(windows)]
type Transport = tokio::net::windows::named_pipe::NamedPipeClient;
#[cfg(unix)]
type Transport = tokio::net::UnixStream;
async fn connect(id: &str) -> Result<Connection<Transport>, String> {
    #[cfg(windows)]
    for n in 0..10 {
        if let Ok(stream) = tokio::net::windows::named_pipe::ClientOptions::new()
            .open(format!(r"\\?\pipe\discord-ipc-{n}"))
        {
            return Connection::new(stream, id).await;
        }
    }
    #[cfg(unix)]
    {
        let mut directories = Vec::new();
        for key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
            if let Some(value) = std::env::var_os(key) {
                directories.push(std::path::PathBuf::from(value));
            }
        }
        directories.push(std::env::temp_dir());
        for directory in directories {
            for n in 0..10 {
                if let Ok(stream) =
                    tokio::net::UnixStream::connect(directory.join(format!("discord-ipc-{n}")))
                        .await
                {
                    return Connection::new(stream, id).await;
                }
            }
        }
    }
    Err("Discord desktop is unavailable. Waiting to reconnect.".into())
}
async fn set_status(status: &RwLock<Status>, state: &str, detail: &str) {
    *status.write().await = Status {
        state: state.into(),
        detail: detail.into(),
    };
}
async fn worker(
    mut desired: watch::Receiver<Desired>,
    status: Arc<RwLock<Status>>,
    done: watch::Sender<bool>,
) {
    let mut connection: Option<Connection<Transport>> = None;
    let mut connected_id = String::new();
    let mut last: Option<Value> = None;
    let mut sent = Instant::now() - Duration::from_secs(5);
    let mut backoff = 3;
    loop {
        let current = desired.borrow_and_update().clone();
        if current.stop
            || !current.settings.enabled
            || current.settings.application_id != connected_id && connection.is_some()
        {
            if let Some(mut old) = connection.take() {
                old.clear().await;
            }
            last = None;
            connected_id.clear();
        }
        if current.stop {
            break;
        }
        if !current.settings.enabled {
            set_status(&status, "off", "Off").await;
            if desired.changed().await.is_err() {
                break;
            }
            continue;
        }
        if current.settings.validate().is_err() {
            set_status(
                &status,
                "notConfigured",
                "Enter a valid Discord application ID.",
            )
            .await;
            if desired.changed().await.is_err() {
                break;
            }
            continue;
        }
        if connection.is_none() {
            set_status(&status, "connecting", "Connecting to Discord desktop…").await;
            match connect(&current.settings.application_id).await {
                Ok(c) => {
                    connection = Some(c);
                    connected_id = current.settings.application_id.clone();
                    backoff = 3;
                }
                Err(message) => {
                    set_status(&status, "unavailable", &message).await;
                    tokio::select! {_=desired.changed()=>{},_=tokio::time::sleep(Duration::from_secs(backoff))=>{}}
                    backoff = (backoff * 2).min(30);
                    continue;
                }
            }
        }
        let activity = activity(
            current.presence.as_ref(),
            &current.settings,
            current.received,
            0.0,
        );
        if last.as_ref() != Some(&activity) {
            let delay = Duration::from_secs(1).saturating_sub(sent.elapsed());
            if !delay.is_zero() && !activity.is_null() {
                tokio::select! {_=desired.changed()=>{continue;},_=tokio::time::sleep(delay)=>{}}
            }
            if let Err(message) = connection.as_mut().unwrap().command(activity.clone()).await {
                set_status(&status, "unavailable", &message).await;
                connection = None;
                last = None;
                tokio::select! {_=desired.changed()=>{},_=tokio::time::sleep(Duration::from_secs(3))=>{}}
                continue;
            }
            sent = Instant::now();
            last = Some(activity);
            set_status(
                &status,
                "connected",
                if current.presence.is_some() {
                    "Connected"
                } else {
                    "Connected · no track"
                },
            )
            .await;
        }
        let c = connection.as_mut().unwrap();
        tokio::select! {
         changed=desired.changed()=>{if changed.is_err(){break;}},
         frame=c.frames.recv()=>{match frame {Some(Ok(Frame{op:3,body}))=>{if write_frame(&mut c.writer,4,&body).await.is_err(){connection=None;last=None;}},Some(Ok(Frame{op:4,..}))=>{c.pong_pending=false;},Some(Ok(Frame{op:2,..}))|Some(Err(_))|None=>{connection=None;last=None;},_=>{}}},
         _=tokio::time::sleep(if c.pong_pending{Duration::from_secs(3)}else{Duration::from_secs(20)})=>{if c.pong_pending||write_frame(&mut c.writer,3,&json!({})).await.is_err(){connection=None;last=None;}else{c.pong_pending=true;}}
        }
    }
    if let Some(mut c) = connection {
        c.clear().await;
    }
    let _ = done.send(true);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn presence_uses_only_actual_metadata_and_speed_adjusted_timestamps() {
        let p = Presence {
            title: Some("Song".into()),
            artist: None,
            album: Some("Album".into()),
            status: "playing".into(),
            playing: true,
            position: 40.0,
            duration: 200.0,
            speed: 0.8,
        };
        let a = activity(Some(&p), &DiscordPreferences::default(), 1000, 0.0);
        assert_eq!(a["details"], "Song");
        assert_eq!(a["state"], "Album");
        assert_eq!(a["timestamps"]["start"], 950);
        assert_eq!(a["timestamps"]["end"], 1200);
        assert!(a.get("assets").is_none());
        let mut paused = p.clone();
        paused.playing = false;
        let a = activity(Some(&paused), &DiscordPreferences::default(), 1000, 0.0);
        assert!(a.get("timestamps").is_none());
        assert_eq!(a["state"], "Album · Paused");
        assert!(activity(None, &DiscordPreferences::default(), 1000, 0.0).is_null());
    }
    #[test]
    fn private_addresses_and_paths_are_never_used_as_presence_strings() {
        for value in [
            "http://music.example/private?token=secret",
            r"C:\Music\song.flac",
            "/srv/music/song.mp3",
            "192.168.1.10",
            "player.tail.ts.net",
        ] {
            assert!(text(&Some(value.into())).is_none());
        }
    }
    #[tokio::test]
    async fn real_framed_ipc_handshake_update_ping_and_clear() {
        let (client, mut server) = tokio::io::duplex(8192);
        let task = tokio::spawn(async move {
            let h = read_frame(&mut server).await.unwrap();
            assert_eq!(h.op, 0);
            assert_eq!(h.body["client_id"], "123456789012345678");
            write_frame(&mut server, 1, &json!({"evt":"READY"}))
                .await
                .unwrap();
            for clear in [false, true] {
                let request = read_frame(&mut server).await.unwrap();
                assert_eq!(request.body["cmd"], "SET_ACTIVITY");
                assert_eq!(request.body["args"]["activity"].is_null(), clear);
                write_frame(&mut server, 3, &json!({"ping":true}))
                    .await
                    .unwrap();
                assert_eq!(read_frame(&mut server).await.unwrap().op, 4);
                write_frame(
                    &mut server,
                    1,
                    &json!({"nonce":request.body["nonce"],"cmd":"SET_ACTIVITY","data":null}),
                )
                .await
                .unwrap();
            }
            assert_eq!(read_frame(&mut server).await.unwrap().op, 2);
        });
        let mut connection = Connection::new(client, "123456789012345678").await.unwrap();
        connection
            .command(json!({"details":"Actual title","type":2}))
            .await
            .unwrap();
        connection.clear().await;
        task.await.unwrap();
    }
}
