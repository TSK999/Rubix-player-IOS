# Rubix Mobile implementation plan

Inspected the 0.3.0 source before implementation. React enters at src/main.tsx;
App.tsx composes desktop navigation/native events. All library requests use
services/navidrome/api.ts -> Rust api_call. Rust uses salted Subsonic MD5 tokens
and an endpoint/parameter allowlist; passwords live in the OS credential store.
services/playback/engine.ts owns two persistent media elements (active + preload),
queue/history/Media Session, one shared AudioGraph with per-element sources.
AudioGraph implements preamp -> 10 filters -> reverb -> analyser -> volume.
Speed uses actual media playbackRate/preservesPitch. Visualizer uses real analyser
samples; artwork palettes use a worker. Zustand holds app/playback/dialog state;
React Query manages library data. Rust saves desktop Preferences. Themes use
central variables. Background import/native asset protocol, window events,
autostart, metadata export, Discord and fullscreen are desktop-specific.

1. Add an explicit platform bridge. Keep native operations behind lazy Tauri
   imports. Browser-only entry loads mobile layout; reuse music models, API,
   queue/engine, processing, themes and audio components.
2. Implement a dependency-free Node production server bound only to
   127.0.0.1:3000. Fixed configured Navidrome destination. Server-side short-lived
   credentials, random HttpOnly sessions, exact origins, CSRF, rate limits,
   authenticated endpoint allowlist, streaming backpressure and Range semantics.
3. Add dedicated touch layout: Home/Search/Library/Settings, mini player,
   viewport Now Playing, touch track menus/queue, existing shared library views.
4. Persist browser preferences/queue/downloads/backgrounds separately by account.
   IndexedDB for explicit offline audio/background blobs; no token caching.
   Service worker caches only public app assets, serves validated offline range
   responses, and never caches authenticated API/stream traffic automatically.
5. Add install manifest/icons from existing branding, lifecycle/interruption
   handling, feature-detected audio controls and mobile battery behavior.
6. Provide Windows production/startup supervision and non-destructive Tailscale
   setup scripts. Inspect version/status before Serve changes. No Funnel/DNS/
   AdGuard/Docker changes; do not overwrite existing 8443 configuration.
7. Test server auth/proxy/stream/security against an actual local HTTP protocol
   fixture, production compilation, existing frontend regression tests, offline
   storage/ranges/queue helpers, and browser integration where executable.
8. Package compiled mobile server + source + unchanged 0.3.0 desktop artifacts,
   Windows scripts, deployment guide and precise verification/known limits.

Environment boundary: this workspace is not the user's Windows host or iPhone.
No access to their running Navidrome, Tailscale, AdGuard, reboot or iOS Safari.
Those deployment/device checks must be explicitly recorded as unverified; local
fixtures are tests, never application fallback data.
