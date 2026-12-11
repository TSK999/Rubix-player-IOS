# Changelog

## 0.5.0 — Connected

- Stream normal iOS playback with AVFoundation, authenticated native cookies, adaptive forward buffering, native PCM equalizer processing and preserved lock-screen/queue controls. Full downloads are now explicit, with progress, cancellation and removal.
- Reuse existing Rubix accounts and profiles. Persist native sessions in Credential Manager/Keychain; use one Supabase SDK refresh lifecycle.
- Add private account-specific Connect discovery, acknowledged remote controls, authoritative state, bounded commands, deduplication and confirmed playback handoff.
- Add stable server identities, persistent listening events/outboxes, native background checkpoints, real listening statistics and revision-checked portable audio/preset synchronization.
- Correct repeat-playback session identity and interrupted-stream recovery; preserve existing local music, favorites/playlists, user settings, themes, startup service and Tailscale scripts.
- Prepare additive backend migrations, corrected local/global Accounts signout, security verification, generated Player types, deployment instructions and rollback. Backend deployment and physical-device acceptance remain pending; see docs/V0.5.0_KNOWN_ISSUES.md.

## Desktop startup animation

- Add the reference-style native CSS entrance with the existing desktop icon,
  lowercase rubix player wordmark and actual startup status updates.
- Resolve the saved theme before creating the visible Tauri window; share preset
  colors with React and use saved wallpaper fallback colors without playing GIFs.
- Reuse secure connection restoration, add bounded ping retries, and warm existing
  Home queries. Keep the existing player/audio context lifecycle and recent history.
- Add reduced-motion handling, retry/continue failure states, and a pre-React asset
  error fallback. Preserve the mobile keyboard update and existing main interface.
- See docs/STARTUP.md for verification, Windows build and remaining runtime checks.

## Mobile keyboard recovery

- Make keyboard-height overrides temporary and restore the full viewport when
  editing ends, even if WebKit still reports the previous shortened height.
- Reset outer document offsets after the closing animation, retaining the
  library/results scroll position and the active playback engine.
- Handle viewport growth without blur, orientation changes and app resumption;
  respect pinch zoom and avoid continuous timers at idle.
- Let Search's keyboard submit key dismiss the keyboard without clearing the query.

## Mobile layout update

- Use the full Home Screen viewport on iPhone, keeping safe-area padding.
- Show Home albums in horizontal rows; keep the full Library album grid.
- Tighten header/footer gaps and separate album text from options controls.
- Preserve playback, themes, authentication and the existing Windows desktop.

## Mobile extension of 0.3.0

- Dedicated iPhone layout/PWA around the shared library, queue, theme and real
  audio engine. Mobile reuses one gesture-unlocked media element across tracks.
- Loopback Node production server with server-side Subsonic authentication,
  HttpOnly sessions, exact origins/CSRF/rate limits and authenticated Range proxy.
- Explicit IndexedDB music downloads, service-worker offline byte ranges,
  browser backgrounds/GIF originals, themes and separate mobile persistence.
- Private Tailscale Serve and Windows background startup scripts, compatibility
  playback option, setup guide and explicit device-verification limits.
- Supplied desktop installer/executable and native code preserved unchanged;
  updated frontend regression/production builds pass.


## 0.3.0

- Add persistent speed/pitch controls on the existing media elements and MediaSession timing.
- Add independently bypassable algorithmic reverb with headroom and soft peak protection.
- Add native Discord desktop IPC, opt-in configuration, status, coalescing, reconnect, and lifecycle clearing.
- Add native fullscreen, interaction-aware auto-hide, shared controls, four layouts, and saved custom presets.
- Add validated managed PNG/JPEG/GIF imports, live background effects, worker GIF animation, pause, visibility suspension, and reduced-motion behavior.
- Add centralized theme tokens, four built-in themes, validated custom theme management and JSON exchange.
- Add theme/custom/multicolor visualizer options while retaining actual audio and artwork data.
- Organize settings and add validated preferences import/export/reset without changing server credentials.
- Preserve 0.1/0.2 configuration migration, metadata draft exports, stream authentication, and media-node reuse.
- See docs/STATUS.md for target-runtime checks that remain unverified.

## 0.2.0

- Reuse the existing two-element playback engine through a single Web Audio processing chain.
- Add a functional ten-band equalizer, preamp, real response curve, bypass, built-in presets, and persistent custom presets.
- Add real spectrum, waveform, and compact visualizers, with attack/decay, sensitivity, peaks, and pause/visibility handling.
- Extract visualizer colors asynchronously from authenticated album artwork, cache palettes, transition between tracks, and provide Amber/Custom alternatives.
- Add the bottom-player Audio panel and Settings visualization controls while retaining charcoal and amber primary controls.
- Separate Navidrome source metadata from observed delivered FLAC/MP3 header information.
- Add a metadata draft editor with existing values, missing-field labels, local cover preview, and atomic external-editor exports. Rubix does not write original tags or trigger a rescan on export.
- Migrate 0.1.0 preferences without changing the credential service or saved server identity.
- Preserve the credential error-string compilation fix and add Windows-host checks and audio/metadata regression coverage.

See docs/STATUS.md for validation evidence and runtime checks still needed on Windows.
