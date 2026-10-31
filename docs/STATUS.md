# Rubix Player 0.3.0 — implementation and validation

The existing Tauri/React player was extended. The authenticated Navidrome bridge, two persistent audio elements, shared AudioContext, queue, library views, playlists, credentials, EQ, artwork palettes, and metadata export workflow remain in use.

## Automated evidence

| Check                                        | Result                                                                                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript, Vite, source/test/E2E typechecks | Passed with `npm run check`                                                                                                                                                                    |
| Frontend tests                               | 43 passed across 12 files                                                                                                                                                                      |
| Rust core tests                              | 26 passed                                                                                                                                                                                      |
| DSP                                          | Real PCM gain/bypass/headroom/volume, analyser FFT/waveform, actual room/ambient tails and peak bounds                                                                                         |
| Speed lifecycle                              | Media playbackRate/preservesPitch bindings, 0.05 increments, live changes without load calls, seek, pause/resume, queue swaps, stop/resume                                                     |
| Discord                                      | Real framed local IPC handshake, SET_ACTIVITY acknowledgement, ping/pong, clear/close; speed-aware timestamps, missing metadata, privacy filtering; frontend synchronization and deduplication |
| Backgrounds                                  | Actual PNG/JPEG/GIF decode/copy, original-byte preservation, two-frame GIF retention, poster generation, bad-format and traversal rejection                                                    |
| Themes/presets                               | Built-in contrast, invalid color/CSS rejection, live CSS tokens, custom save/export, layout+visualizer restoration without changing EQ/speed                                                   |
| Migration/reset                              | 0.1/0.2 preferences preserve server and EQ; legacy Amber becomes Theme Accent; reset preserves connection identity and queue                                                                   |
| Networking                                   | Real loopback authenticated stream requests, trusted CORS/preflight, ranges, MP3/FLAC byte integrity, observed header facts, capability rotation                                               |
| Windows host compilation                     | Passed for x86_64-pc-windows-msvc                                                                                                                                                              |
| Windows production executable / NSIS         | Passed: production Windows x64 executable and NSIS installer built. Installer extraction and payload comparison passed; only the expected Tauri bundle marker differs.                         |
| Browser E2E                                  | 10 tests included/typechecked; not executed here because Chromium exits at startup with SIGTRAP in this environment                                                                            |

Frontend/UI tests use controlled native IPC at the test boundary. DSP tests process actual PCM through the production graph with web-audio-engine. Protocol tests exchange actual framed bytes through local streams. These establish implementation behavior; they are not evidence of an installed Windows/WebView2 listening test or a live Discord profile.

## Implemented behavior

Speed is 0.50×–1.50× with natural pitch changes by default and optional media-element pitch preservation. Reverb is a real damped-feedback effect after EQ, with independent bypass, persistent presets/mix, headroom, and a soft ceiling. No source is recreated for these settings. Analysis remains after effects and uses actual frequency/time-domain data.

Fullscreen uses the native window API and shares existing controls. Auto-hide retains active dialogs, menus, and sliders. Backgrounds are validated, copied to managed storage, and referenced by generated IDs. GIF bytes remain animated; WebCodecs/OffscreenCanvas frame timing occurs in a worker and stops while hidden or paused. The fallback uses native image animation and pauses to a poster.

Themes use centralized variables. Custom data is validated for hex colors, supported fields, size, and contrast. Preferences JSON excludes server configuration and OS credentials. Saved fullscreen presets include background effects, artwork appearance, controls, and visualizer settings; speed/EQ/reverb remain independent.

Discord is opt-in and requires a real application ID and application icon setup. It uses the documented desktop IPC protocol, never authenticated album-art URLs. It reconnects independently of audio and clears on stop, disable, and exit. The application's registered Discord name/icon is controlled by the supplied application ID, not by a fabricated ID in Rubix.

## Unverified target behavior and limitations

- **Installed Windows/WebView2 behavior has not been exercised here.** Actual audible pitch lowering/raising, pitch preservation quality, reverb listening, native fullscreen transitions/dialogs, GIF rendering, media keys, tray behavior, and GPU/CPU usage still require a Windows PC. The minimum installer WebView2 version is 124; current runtimes are preferred.
- **Live Discord has not been exercised.** No real application ID or Discord desktop account/session was supplied. The service and protocol are implemented and tested locally; profile display, icon assets, and live-client restart behavior remain acceptance checks.
- **Browser E2E remains unrun here.** Included tests cover decoding, frequency changes with speed/pitch preservation, seeks, analyser reuse, GIF animation/pause, themes, fullscreen, and persistence against a fixture IPC boundary.
- GIFs are bounded to 20 MB, 4096 pixels per dimension, 400 frames, and 160 million total decoded frame pixels. Worker playback loops the animation. On runtimes without ImageDecoder/OffscreenCanvas, pause displays the first-frame poster rather than retaining the current frame. Reduced motion always displays a still frame.
- Settings exports retain background identifiers, not image bytes. Another PC must import its own background files. Missing/corrupt images fall back to the theme background with an error.
- The build is unsigned. No Windows MSI is produced in the cross-build environment; the included Windows workflow can build MSI and NSIS on Windows.
- No WASAPI exclusive mode, bit-perfect output, sample-accurate gapless playback, manual output-device selection, or separate native SMTC backend was added. Transcoded seeking still depends on the server. Web Audio and the shared output device may resample.
- Metadata editing remains **draft export/external editor only**. Rubix never modifies original music files or rescans on export. Apply tags/artwork externally to an authorized writable file, scan Navidrome, then refresh Rubix.

## Windows acceptance checklist

Verify original MP3/FLAC streaming and seeking; speed extremes and natural pitch; Preserve Pitch; reverb presets/mix/bypass alongside EQ; actual spectrum/waveform output; track/queue/repeat transitions; settings restart/migration; fullscreen entry/exit/shortcut/auto-hide while music continues; PNG/JPG/GIF imports and effects; GIF pause/reduced-motion/minimized behavior; all built-in/custom themes and JSON exchange; saved layouts; and actual Discord metadata, timestamps, stop/disable clearing, and reconnect. Measure CPU/GPU usage with visualization and an animated background enabled. Do not treat these target checks as completed solely because compilation succeeds.
