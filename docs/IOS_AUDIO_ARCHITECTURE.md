# Native iOS architecture — milestone 2

The existing React mobile/library UI runs in the bundled Capacitor WKWebView.
Native URLSession handles sign-in, session restoration, library requests, artwork
and audio acquisition through the existing private Rubix Node proxy. One native
AVAudioEngine and AVAudioPlayerNode own foreground playback. This is complete-track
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

M2 explicitly pauses on lock/background, interruption and headphone removal.
M3 adds background playback and system remote/Now Playing controls; M4 adds native
speed/pitch, EQ/reverb and real analysis. Those controls are not simulated here.
Permanent offline downloads remain M5. Phone/private-server acceptance remains
separate from CI rendering/transport tests.
