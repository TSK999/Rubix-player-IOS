# Native iOS architecture — v0.5.0 Connected

The bundled React/Capacitor UI and actor-owned native player remain in place. Normal online
playback now uses `NativeProxy.stream` and `ProgressiveAudioDriver` (AVPlayer/AVURLAsset)
with the existing authenticated proxy cookie and a preferred 20-second forward buffer.
AVFoundation owns byte ranges, buffering and format decoding. Obsolete item loads are
cancelled; reconnect retries preserve the actual source position. No normal-play request
requires a full track download and the old next-track download prefetch is disabled.

A native MTAudioProcessingTap applies ten RBJ biquads and preamp to the streaming PCM.
AVPlayer spectral/varispeed algorithms retain speed with optional pitch preservation. The
existing AVAudioEngine file path and Audio Units remain for explicit offline or legacy cached
files. Neither transport adds independent pitch shifting or ReplayGain. Native reverb and
visualization remain unsupported, as in the audited baseline.

`NativeDownloads` owns explicit download progress, cancellation/removal and account-scoped
permanent files (2 GB total, 256 MB per track). The original 512 MB evictable cache is retained
for upgrades; online play does not populate it. Format observations come from AVFoundation;
unavailable codec/bit-depth information is omitted.

`NativeListening` persists real native listening deltas while JavaScript is suspended and
exports metadata to the same account's IndexedDB outbox after resume. Rubix identity tokens
use a separate Keychain service. Music proxy secrets still use the original vault. No audio,
private URL or credential crosses Connect. Connect requires a running foreground WebSocket;
background audio and lock-screen commands remain native.

The iOS build continues to exclude the browser audio engine and web service worker. Account
synchronization may use IndexedDB for metadata; it never becomes the audio transport.
The original system controls, interruption handling, paused queue restoration and startup
ownership are retained. Physical iPhone streaming/DSP/network acceptance is still required;
see [current results](V0.5.0_TEST_RESULTS.md) and [release boundaries](V0.5.0_KNOWN_ISSUES.md).

## Historical milestone 3 architecture

The following describes the pre-v0.5.0 implementation for comparison. Its full-track online
acquisition, automatic lookahead and no-IndexedDB statements are superseded above.


The existing React mobile/library UI runs in the bundled Capacitor WKWebView.
Native URLSession handles sign-in, session restoration, library requests, artwork
and audio acquisition through the existing private Rubix Node proxy. One native
AVAudioEngine and AVAudioPlayerNode own playback in foreground and background. This is complete-track
download before playback, not progressive streaming.

| Component | Responsibility |
| --- | --- |
| NativeServices | Application-lifetime HTTP, cache, proxy and player instances |
| NativeHTTP | Ephemeral URLSession, normal TLS, redirects rejected, bounded JSON and disk downloads, throttled real byte progress and cancellation |
| NativeProxy | Validated existing Tailscale HTTPS origin, allowlisted metadata operations, exact cookie/Origin/client/CSRF protocol, generation guards against old-account replies |
| KeychainSessionVault | Host-scoped session/CSRF secrets; after-first-unlock, this-device-only; no saved password |
| NativeCache | Hashed account-scoped paths, atomic promotion, LRU eviction, pinned playing file; 512 MiB total, 256 MiB track, 8 MiB artwork, 12 MiB metadata |
| NativeAudioDriver | AVAudioFile decoding, source-frame seeking, native position, actual delivered format and one reused source node |
| NativePlayer | Actor-owned queue, completion, shuffle/repeat, cancellation, source time, gain and atomic paused session restoration |
| RubixShellPlugin | Typed schema-2 commands/events; metadata JSON and local artwork paths; no audio bytes/base64/PCM over the bridge |
| React native facade | Commands and state mirror only; no JS audio source, timer-driven clock or queue advancement |

The shared Home, Search, album, artist, playlist, favorites and track screens,
queue, mini-player and transport controls are reused. Vite aliases select the
native facade and native track rows. Browser AudioContext/HTML audio, IndexedDB,
service workers, Tauri and browser authentication cannot enter the compiled iOS
bundle; the isolation checker still enforces this. Desktop and web engines are
preserved. No dependency versions or Node/Rust proxy behavior are changed in M2.

## Existing proxy protocol

Use `https://<machine>.<tailnet>.ts.net:8443`; loopback would refer to the phone and
is rejected. No Windows service, port, DNS, AdGuard, Docker, Navidrome or Tailscale
configuration is changed.

Login POSTs username/password with exact configured Origin and X-Rubix-Client: 1.
The server authenticates upstream and returns a Secure host-only __Host-rubix
cookie, namespace and CSRF value. Native networking manually sends the cookie;
mutations additionally send Origin/client/CSRF headers. No browser cookie sharing
or relaxed backend origin policy is assumed. POST operations are not retried.
Restore checks both /api/auth/session and the actual Navidrome ping with bounded
GET retries/timeouts. Library calls use /api/navidrome/<allowlisted-endpoint>;
stream files use /api/stream/<id>?quality=original, 320, 192 or 128; artwork uses
/api/cover/<id>?size=.... Source IDs never become caller-provided file paths/URLs.

Expiry clears native cookie/CSRF but retains the authorized account descriptor
for offline cached data. Explicit sign-out removes that descriptor and resets
playback even if server revocation cannot connect. Account changes cancel old
requests and invalidate old native/JS results. Cached files are isolated by both
server origin and server namespace. Passwords and session secrets never enter
ordinary settings or exports. Keychain production code is compiled; tests inject
a memory vault without requiring real credentials.

## Playback and startup

URLSessionDownloadTask writes to disk with byte limits; only completed files
are atomically adopted. Partial downloads are removed. Real byte progress is
shown; no percentages are fabricated. Cached audio bytes stay native. This cache
is opportunistic and OS-evictable, not permanent Downloads.

The engine is created on Play, never startup. Track changes/seeks reuse the same
source node. Completion enqueues actor work rather than stopping a player inside
the audio callback. Cancellation tokens prevent late playback after pause, skip,
stop or account changes. Source sample frames determine seek/time/duration.
Changing stream quality applies on the next file load without relabeling the
current delivered format. Gain controls the application mixer, not system volume.

Native queue state is bounded to 2,000 tracks / 2 MiB and restored paused without
autoplay. Full native state events accompany changes; compact source-time and
progress deltas are throttled and suspended while hidden. Foregrounding reconciles
the actual native queue rather than restoring stale React state.

Source format fields come from Navidrome; delivered codec/sample rate/channels/
duration come from the actual decoded AVAudioFile. Bit depth is shown only when
known from PCM file metadata. Missing values are omitted. No bit-perfect claim.

The genuine logo/reveal and saved-theme first controllable view are retained.
The shared atomic PreferencesStore protects simultaneous preference/endpoint
writes. Startup is a Strict Mode singleton: assets, native settings, actual session
restore/ping, library request and final native connectivity check. Failure opens
the disconnected/cached offline state without false Ready or permanent overlay;
critical settings failure offers Retry. No audio session or autoplay at launch.

## Background, system controls and DSP

`NativeSystemMedia` is an application-lifetime iOS service, installed once by
NativeServices. The packaged Info.plist enables only the audio background mode.
AVAudioSession playback category is activated on Play. Backgrounding hides UI
notifications without pausing the native engine. Native queue completion,
lookahead and disk acquisition continue independently of WKWebView. A bounded
UIApplication background task bridges a track download gap; expiry cancels the
load with an actionable error rather than pretending audio is playing.

MPRemoteCommandCenter handles play/pause/toggle, stop, previous/next and source-time
seeking. MPNowPlayingInfoCenter receives actual title/artist/album, native cached
artwork, original duration/position and playback rate. Artwork and commands never
use browser transport. Observers/remote targets have one native owner. Headphone
removal pauses; interruption resume requires the system's shouldResume flag and
no intervening user pause/stop. Media-service reset invalidates the driver and
requires a deliberate Play. Output configuration changes recreate a stopped
driver at the last source position only if playback was active; paused/interrupted
playback stays paused. No auto-resume on app launch or foregrounding.

The single native graph is player → AVAudioUnitVarispeed → AVAudioUnitTimePitch →
AVAudioUnitEQ (ten bands and global preamp) → mixer → output. The same player node
and units are reused for track changes/seeks. EQ is parametric, one octave wide,
at 31/62/125/250/500/1k/2k/4k/8k/16k Hz, gain −12…+12 dB and preamp −24…0 dB.
Bypass also restores unity preamp. Existing preset/custom settings use the same
atomic native preference file; updates apply to the live graph and report errors.

Speed is 0.50–1.50× in 0.05 steps. Coupled mode uses varispeed only; Preserve Pitch
uses time-pitch only, with the other rate neutral to avoid multiplying the speed.
Controls do not restart playback or change original file duration. Source-time
seeking remains native. No bit-perfect claim is made for processed audio.

The frequency curve queries the actual Audio Unit frequency response property.
When the current Audio Unit/runtime does not expose it, the UI explicitly marks
the curve unavailable. It does not draw an estimated curve as a measurement.
Reverb, native visualization and permanent offline downloads remain future work.

Actual phone lock-screen behavior, Bluetooth/AirPlay/calls, private Tailscale
access, long gaps and CPU/heat still require physical-device acceptance. The
native hidden-state tests are not represented as locked-iPhone evidence. Force
quit, server outages and arbitrary background download time are not guaranteed.
