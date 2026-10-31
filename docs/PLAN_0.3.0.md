# Rubix Player 0.3.0 implementation plan

The current engine owns two HTMLAudioElements for active playback and preloading, and one AudioContext with one source per element. EQ and analysis share one serial graph. Rust owns validated atomic preferences, authenticated Navidrome networking, and local media proxying. React transport, artwork, queue, Audio panel, and canvas visualizers can be reused.

1. Add playbackRate and preservesPitch to both existing elements, preserve settings through swaps, and update media-session timing. Add reusable Speed & Pitch controls and tests.
2. Insert a fixed, independently bypassable algorithmic reverb after EQ and before analysis. Use bounded feedback, headroom, and peak protection; test real rendered PCM and bypass.
3. Implement documented Discord desktop IPC in an isolated native actor. Whitelist presence metadata, synchronize real playback, coalesce updates, reconnect, clear on disable/exit, and expose honest connection status. Require a real application ID; never send private artwork URLs or server data.
4. Add an actual native fullscreen transition and a dedicated Now Playing layout using existing transport/queue/audio controls. Keep the engine independent of view lifetimes. Add keyboard, Escape, and interaction-aware auto-hide.
5. Import validated images through native dialogs into managed storage. Retain original GIF data and animate outside React with a pauseable decoder/canvas, visibility suspension, and reduced-motion support. Provide a live background preview.
6. Centralize theme tokens, apply them throughout existing components, and implement validated theme creation, editing, management, and JSON import/export.
7. Add built-in fullscreen layouts and saved custom presets. Extend actual visualizer colors to theme/custom/multicolor while retaining cached artwork extraction.
8. Run appropriate unit, DSP, native protocol/storage, type/build, and browser checks. Build the Windows executable and installer, inspect payloads, preserve settings migration, and document any target-runtime checks that cannot run in this environment.

No local music-file editing, extra playback engine, mock library, simulated visualization, or Discord credential/token flow is added. Version changes to 0.3.0 follow implementation and validation. Installed Windows/WebView2 and live Discord behavior must be reported separately from compile and automated protocol tests.
