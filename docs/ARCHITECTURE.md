# Architecture

## Native boundary

The frontend uses Tauri IPC for metadata and settings. It never constructs an authenticated Navidrome URL. The native core validates the server address and allows only the endpoints and parameters used by the interface. The command surface cannot access arbitrary URLs or arbitrary server administrative operations.

The initial password crosses IPC once. Rust verifies it with `ping`, saves it in the OS credential store, and retains a zeroizing, shared session secret while connected. Each upstream request uses a fresh UUID salt and the protocol's MD5(password + salt) token. MD5 is used only because this is the Subsonic token protocol; transport security comes from HTTPS or the user's private network.

The HTTP client does not follow redirects, so authentication parameters cannot be forwarded to an unexpected host. TLS verification remains enabled. Raw request errors and server-provided error text are replaced with fixed, actionable messages. There is no request-logging middleware, credential logging, analytics, or telemetry.

On Windows, the keyring backend uses Windows Credential Manager. The source also selects macOS Keychain or Linux Secret Service for development on those systems. Linux requires a working desktop secret service and native Tauri dependencies; there is no plaintext credential fallback.

## Media bridge

Rust starts an HTTP listener on an OS-assigned port, bound only to `127.0.0.1`. A random capability forms the first path segment. It is rotated on connection changes and disconnects; callers with an old capability are rejected.

The two routes are:

```text
/{capability}/cover/{encoded-id}?size=600
/{capability}/stream/{encoded-id}?quality=original
```

The routes accept only media IDs and supported quality or artwork size values. Rust supplies authentication from the current session. The loopback URL carries no Navidrome username, password, or authentication token. Requests with a Host other than the bridge address or an untrusted browser Origin are rejected. Remote pages receive no Tauri capabilities, and the production CSP permits media only from the local bridge.

Audio is forwarded with backpressure rather than downloaded as an entire track. Range and If-Range requests, partial-content responses, content length, and seek-related response headers are preserved. Response stream errors are sanitized before crossing into the HTTP body. Each upstream connection has an eight-second connection timeout; metadata requests have a 25-second overall timeout and streams have a 60-second read timeout.

Original quality requests use `format=raw`. The optional MP3 choices request a bitrate ceiling from the server. The frontend displays the effective request preference captured when the current stream was loaded. Audio Info distinguishes the source file reported by Navidrome from the received stream. A bounded 64 KiB prefix is inspected for FLAC STREAMINFO or an MP3 frame header, and every buffered chunk is replayed unchanged before the remainder is streamed. Tests compare full MP3/FLAC response bytes and ranged FLAC bytes against actual fixtures. Observed information is scoped to the current capability, track ID, and requested quality. Unknown values remain absent; no stream bitrate is inferred from the request. This is not a measurement of the resampled output signal.

## Playback

`PlaybackEngine` owns two HTMLAudioElements outside React component lifecycles. One is active; the other may preload the next queued entry. Media events, not optimistic UI toggles, update the shared playback state. The footer, queue, and expanded player subscribe to the same store.

The engine supports play, pause, seek, volume, previous/next, repeat off/all/one, and Fisher-Yates shuffling of the unplayed queue tail. Each queue entry has its own key, so duplicate tracks remain distinguishable. Removing an entry before the current track updates the queue index without restarting audio.

Preloading reduces track transition delays but does not provide sample-accurate gapless playback. Both persistent elements set `crossOrigin=anonymous` before a stream URL is assigned. The bridge handles trusted-origin CORS, Range/If-Range preflights, and readable cover responses; no upstream credentials are sent by the media element. Output uses the WebView2 decoder and Windows shared audio device; it makes no bit-perfect or exclusive-mode claim. MP3/FLAC decoding and seek behavior must be verified in the target WebView2 build before releasing the app.

When supported, MediaSession receives metadata, artwork, playback state, position, and action handlers. System tray transport events reach the same engine. Browser media actions are conditional on runtime support; no separate native Windows SMTC implementation is included.

A future native output backend can replace the class behind the existing transport methods and playback store. It would need native device enumeration, decoding, buffering, sample timing, and WASAPI session ownership. The Navidrome and queue modules can remain shared.

## Caches and persistence

- Native settings: server URL, username, volume, streaming preference, density, scale, sidebar, tray, preloading, and nested audio preferences in the Tauri app data directory. No credentials. Audio settings use serde defaults for 0.1.0 migration, validate all numeric bounds, and preserve up to 32 custom presets. Native writes remain atomic; frontend writes are serialized. Sliders preview immediately and commit on release, key-up, or blur.
- OS credential store: password, keyed by application service and server/user identity.
- Window-state plugin: position, dimensions, and window state between launches.
- Native metadata: successful read responses for 60 seconds, separated by server and username. Favorite, playlist, and scrobble mutations invalidate that account's metadata cache. Health checks always use the network.
- Native artwork: cached by account, media ID, and image size. The UI uses native cached bytes through the same bridge, with lazy image loading.
- React Query: bounded-lifetime in-memory query cache, cleared on connection changes.
- Recent tracks: at most 40 actual playback starts in localStorage, separated by server and username. No credentials or stream URLs are saved.
- Startup preference: owned by the OS autostart registration through the Tauri plugin.

Refresh and Clear cache affect the application cache only. Disconnect also removes this device's recent list. The music library is never written to or deleted. Artwork disk cache currently has manual clearing rather than an automatic size quota. No offline playback or whole-audio-file cache is implemented.

## Large libraries

Albums are fetched in pages of 60. Tracks are fetched in pages of 500 with an explicit Load more action; the track table virtualizes the rendered rows. Sorting in that table applies to loaded tracks. Album sorting is performed by the server. Search is debounced by 250 ms and requests at most 12 artists, 24 albums, and 100 tracks per query. Search result pagination is not yet included.

## Native packaging

The Tauri host supplies a custom, resizable title bar; window state persistence; a tray menu; minimize-to-tray on close; and optional autostart. The installer configuration requests NSIS and MSI bundles and a WebView2 bootstrapper. The included GitHub workflow performs Windows builds; it does not publish a release or send any messages.

## Shared audio graph

`PlaybackEngine` keeps the two existing HTMLAudioElements. `AudioGraph` creates one AudioContext lazily and exactly one MediaElementAudioSourceNode for each element, then reuses those sources through track swaps and seeks. Only one element plays at a time. Sources feed one serial chain:

```text
Existing media element → Preamp Gain → 10 peaking BiquadFilters → Reverb / bypass → Analyser → Master volume Gain → Output
```

The second element feeds the same preamp when it becomes active; it is never a second output path. Media element volume becomes unity after routing, so master volume is not applied twice. The whole output chain is connected before media sources are rerouted. The AudioContext is resumed in the originating playback action. It suspends after a short pause debounce when both elements are paused, including when the panel is opened while idle. No source or filter is recreated on a track change.

EQ bands are 31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, and 16000 Hz, Q=√2. Frequencies are bounded below Nyquist for unusual output rates. Gain is limited to ±12 dB; preamp spans −24 to 0 dB. Parameters ramp with a 12 ms time constant to reduce clicks. Bypass uses unity preamp and zero-dB peaking filters, which are identity filters. It neither reconnects nodes nor creates a parallel dry path. Saved gain values remain intact. The graph is still Web Audio processing; bypass is not a bit-perfect-output claim.

The response SVG calls the actual filter nodes' `getFrequencyResponse`, multiplies their magnitudes and preamp gain, and plots 160 logarithmically spaced points. Master listening volume is excluded. Auto headroom derives its attenuation from the same response. It is not a brick-wall limiter and cannot guarantee protection for every transient.

The analyser uses a 4096-sample FFT. All visualizer instances share preallocated frequency and waveform buffers sampled at most 30 times per second. Canvas rendering uses requestAnimationFrame capped at 30 fps and a maximum DPR of 2. Spectrum and Minimal average FFT power in 64 or 48 logarithmic bins and use time-based attack/decay smoothing. Waveform reads actual time-domain samples. Rendering stops on pause, stop, disabled settings, hidden documents, offscreen views, and unmount; the paused canvas clears. No timers synthesize motion.

If the runtime has no AudioContext, the existing media-element output continues and controls explain that EQ and analysis are unavailable. A partially failed graph cannot safely reconnect a media element to its original output, so initialization errors stop playback and request a restart instead of presenting silent processing as working.

## Artwork palettes

Cover bytes are fetched from the authenticated native loopback bridge with omitted browser credentials. JavaScript never fetches a credential-bearing Navidrome URL. The bridge returns image bytes with CORS headers for the trusted Tauri origin. A worker decodes to a 64×64 image using createImageBitmap and OffscreenCanvas. Where those APIs are unavailable, a bounded 48×48 extraction is scheduled during idle time on the main thread.

Deterministic color quantization scores saturation and contrast, then selects distant accent candidates instead of just the most common pixel. Near-black, near-white, and dull pixels are deprioritized when distinctive accents exist. Visibility correction preserves hue, including neutral grayscale artwork. Flat covers reuse their actual color instead of inventing unrelated accents. Missing, transparent, failed, or timed-out artwork falls back to the active theme accent.

Palettes and pending jobs are cached by server/account/artwork identifier with a 128-entry memory bound. Refresh library clears caches and increments an artwork revision; stale jobs cannot repopulate the cache. Track artwork changes crossfade visualizer colors over 500 ms. Only canvas drawing receives the palette; the sidebar, buttons, navigation, and response curve use the selected theme tokens. Color changes never generate bar heights.

## Metadata export boundary

The track menu opens an editor populated by `getSong`, with listing values as a visible fallback if the detail request fails. All eight requested text fields and local artwork selection are available. The draft lives separately from the original record; exporting never mutates the library query cache or pretends tags were saved to the server.

`export_metadata` opens the Windows native save dialog through the Rust dialog plugin. After the user chooses a destination, the core requires a ZIP destination, validates bounded fields and PNG artwork, and atomically writes a ZIP through a temporary file. It includes exact JSON, a normalized TSV import row, an Mp3tag format string, optional PNG artwork, and instructions. Tests confirm the original source bytes remain unchanged and invalid artwork produces no output.

The server-reported path is descriptive data only. No backend method resolves it, opens it, writes the read-only mount, edits tags, or starts a rescan. A future local editing service would require explicit music-directory authorization, canonical containment checks including symlinks, an established tagging library preserving encoded audio, atomic or backed-up writes, embedded art, and a rescan only after a successful actual file edit. This service is not part of 0.2.0; the delivered workflow is export and external editing.

## 0.3.0 extensions

Both persistent media elements receive playbackRate and pitch-preservation settings. Unchanged values are not reassigned, avoiding unnecessary decoder/time-stretch reconfiguration during other settings changes. MediaSession receives the effective speed. Stop is distinct from pause for Discord lifecycle clearing while retaining the queue for resume.

The fixed graph is now source → EQ preamp/filters → reverb wet/dry sum → optional soft peak shaper → analyser → master volume → destination. Four damped delay feedback combs form the algorithmic reverb. Feedback is bounded and return gains normalized; enabled reverb reserves 3 dB. Reverb bypass restores unity dry gain and mutes wet input/output without reconnecting nodes. No effect change creates another source, context, or output.

The native Discord actor communicates only with the desktop IPC socket. A dedicated reader owns partial frames so settings updates cannot cancel a half-read frame. Payload/frame sizes and response timeouts are bounded; ping/pong detects stalled clients; reconnect backoff tops out at 30 seconds. Frontend updates are coalesced and ignore ordinary clock ticks. Native payload construction whitelists metadata, excludes path/URL-like strings, and never receives the Navidrome session secret. Timestamp anchors account for playback speed. Disable/stop/exit clear activity; connection problems cannot block audio. An actual application ID/icon must be configured by the user.

Native background import uses an explicit file dialog, image decoding, size/dimension/frame budgets, generated IDs, atomic managed-file writes, and a first-frame poster. Original encoded image bytes are retained. Resolution uses only validated IDs inside the managed directory, including canonical containment checks. The Tauri asset protocol is scoped to that directory. GIF decoding/timing is isolated in a worker and React handles only lifecycle and controls. Canvas instances are created per effect lifecycle so development StrictMode never retransfers an already transferred surface.

Theme definitions and contrast validation are centralized. Native JSON validation and frontend color checks accept data only. CSS variables apply instantly and remain separate from artwork color extraction. Settings files serialize Preferences rather than Config, so importing/resetting preferences cannot replace server identity or credentials. Existing atomic settings writes and serialized frontend commits remain in place.

Fullscreen is a native window state plus a dedicated view. The audio engine outlives both views. Hidden regular views stop visualizer/GIF work through visibility observation; native minimize/hide events also suspend rendering. Active dialogs, menus, sliders, or keyboard focus prevent auto-hide. Layout presets store only layout/background/visualizer appearance, preserving independent audio settings.
