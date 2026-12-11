# Rubix Player

## v0.5.0 — Connected

Native iOS playback now streams progressively through AVPlayer with a preferred 20-second
forward buffer, native EQ, speed/pitch preservation and system media controls. Permanent
downloads are explicit and separately managed. The existing AVAudioEngine path remains for
offline files. Desktop and web keep their existing playback engines, themes and settings.

The existing Rubix account connects private devices, remote controls, acknowledged handoff,
listening history, statistics and portable audio preferences. Navidrome music playback remains
available without a Rubix account. Music, credentials and private server URLs stay on the
device/server.

**The managed Lovable backend changes are prepared, not deployed.** Apply
[LOVABLE_DEPLOYMENT.md](LOVABLE_DEPLOYMENT.md) before accepting production cloud features.
Read the [release notes](docs/V0.5.0_RELEASE.md), [configuration](docs/V0.5.0_CONFIGURATION.md),
[validation results](docs/V0.5.0_TEST_RESULTS.md), [known issues](docs/V0.5.0_KNOWN_ISSUES.md)
and [performance evidence](docs/V0.5.0_PERFORMANCE.md).

Read [iOS build instructions](docs/IOS_BUILD_WINDOWS.md), [signing](docs/IOS_SIGNING.md) and
[architecture](docs/IOS_AUDIO_ARCHITECTURE.md). The macOS workflow compiles and validates an
unsigned device IPA; sideload signing and physical-device acceptance remain separate.

```powershell
npm.cmd ci
npm.cmd run ios:sync
npm.cmd run ios:verify
```

The desktop startup update is documented in [docs/STARTUP.md](docs/STARTUP.md). Windows
startup scripts, the web supervisor and existing Tailscale configuration are retained.

## iPhone PWA extension

The project now also builds a private mobile PWA with an authenticated Node
production server. It reuses the desktop library, audio/queue, visualization and
theme code. Browser state is separate from desktop settings. Prebuilt web assets
and Windows startup/Tailscale Serve scripts are included in the mobile package.

Read [Mobile setup](docs/MOBILE_SETUP.md) for installation and
[Mobile verification](docs/MOBILE_VERIFICATION.md) for executed tests and the
Windows/iPhone acceptance checks that still require your devices.

```powershell
npm.cmd ci
npm.cmd run web:check
npm.cmd run web:start
```

The foreground server binds exclusively to 127.0.0.1:3000. Configure private
Tailscale HTTPS on 8443 using the supplied inspected/non-destructive workflow.
No AdGuard, DNS, Docker or Navidrome configuration changes are required.

Tauri v2 desktop client for an existing Navidrome server. React, TypeScript, Tailwind CSS, Rust, and Lucide; charcoal surfaces with restrained amber controls. No cloud music account is required.

Version **0.3.0** extends the existing player with Speed & Pitch, real reverb, Discord desktop presence, native fullscreen, managed image/GIF backgrounds, themes, and saved layouts. EQ, artwork-adaptive analysis, audio information, and metadata draft exports remain available. Existing Navidrome connections, controls, queue behavior, and charcoal/amber styling are preserved. Read [validation and limitations](docs/STATUS.md) for the checks completed and the Windows checks still required.

## Develop on Windows 10/11

Install these prerequisites:

- Node.js 22.12 or later (Node.js 24 recommended).
- Rust through rustup, using the MSVC toolchain. `rust-toolchain.toml` pins Rust 1.99.1.
- Visual Studio 2022 Build Tools with **Desktop development with C++** and the Windows 10/11 SDK.
- Microsoft Edge WebView2 Runtime. The production installer is configured to download its bootstrapper when needed.

From this directory in PowerShell:

```powershell
npm.cmd ci
npm.cmd run desktop:dev
```

Run the desktop command for normal development. `npm run dev` serves only the interface; browser mode deliberately cannot connect to Navidrome because it has no native credential store or authenticated streaming bridge.

No `.env` file, server address, password, or cloud API key is required in the source tree.

## Connect to Navidrome

1. Start the desktop application.
2. Enter the server's full root URL, username, and password in **Connect Server**. A root URL may include a reverse proxy subpath, such as `https://music.example.com/navidrome/`.
3. Choose **Connect**. Rubix calls `rest/ping.view` with salted token authentication before saving the connection.
4. Browse Albums, Artists, Tracks, or Playlists. Double-click a track, press Enter on a focused track row, or use Play.

HTTP private Tailscale addresses, localhost, and HTTPS addresses are supported. Tailscale must be connected on the PC if the server uses a tailnet address. Use the final server URL, without `/rest/ping.view`, embedded credentials, query parameters, or fragments. HTTPS requires a valid certificate trusted by the Rust TLS backend; custom CA configuration is not included and certificate validation is never disabled.

Passwords are stored in **Windows Credential Manager**, using the service name `com.rubix.player`. Only server address, username, and nonsensitive preferences are written to the settings file. Disconnect removes the saved credential and local cache. Rubix never modifies the server's original music files.

If authentication fails after a password change, use **Settings → Server → Edit connection** and enter the new password. **Refresh library** clears the client cache and reloads metadata; it does not initiate a server rescan.

## Windows production build

On a Windows development machine with the prerequisites above:

```powershell
npm.cmd ci
npm.cmd run check
cargo test -p rubix-core --locked --lib
cargo check -p rubix-player --locked
npm.cmd run desktop:build
```

Cargo workspace output is written beneath the project root:

```text
target/release/rubix-player.exe
target/release/bundle/nsis/*-setup.exe
target/release/bundle/msi/*.msi
```

The build command requests both a per-user NSIS installer and an MSI. These are unsigned unless you supply a Windows signing certificate through Tauri's normal signing configuration. Installer generation requires access to Tauri's packaging tool downloads.

The included [Windows build workflow](.github/workflows/windows-build.yml) runs checks and browser playback tests, builds both installers on a Windows runner, and uploads the executable and installer artifacts. Add the source to your own GitHub repository, open Actions, and run **Windows build**. See [current release validation](docs/V0.5.0_TEST_RESULTS.md) for the actual build runs and packaged-output status.

## Controls

| Action                     | Control                                                   |
| -------------------------- | --------------------------------------------------------- |
| Search                     | Ctrl+K                                                    |
| Play / pause               | Space, outside form controls                              |
| Previous / next            | Ctrl+Left / Ctrl+Right                                    |
| Play focused track         | Enter                                                     |
| Track / album actions      | Right-click, track action button, or Shift+F10 on a track |
| Close overlay              | Escape                                                    |
| Queue management           | Queue button; move, remove, play next, clear upcoming     |
| Exit while using tray mode | Tray menu → Quit                                          |

Playback uses a single engine outside page component lifecycles. Navigating the library does not create or destroy the audio engine. MediaSession actions and metadata are registered when the runtime supports them. System tray actions use Tauri events.

## Audio controls

Open **Audio** in the bottom player for **Speed & Pitch**, **Equalizer**, **Reverb**, **Visualizer**, and **Audio Info**.

- The equalizer processes the actual stream through ten peaking filters from 31 Hz to 16 kHz, with ±12 dB adjustment. Changes ramp smoothly during playback. Bypass sets every filter to zero dB and preamp to unity without reconnecting the graph. It preserves your saved curve.
- Choose Flat, Bass Boost, Vocal, Treble Boost, Warm, or save a named custom preset. Reduce **Preamp / headroom** when boosting. **Auto headroom** calculates attenuation from the actual combined frequency response with a 1 dB margin; it is not a limiter. The response curve above the sliders includes preamp attenuation.
- Spectrum uses 64 logarithmic frequency bars, Waveform displays actual time-domain samples, and Minimal uses 48 compact bars. The footer always uses the compact view. Sensitivity, attack, decay, and peak indicators are configurable. Pausing clears the canvas and stops its animation loop; hidden and offscreen views also stop drawing.
- **Artwork** is the default visualizer color mode. A worker extracts a small, contrast-adjusted palette from the actual authenticated cover image, caches it by server/account/artwork ID, and transitions colors over 500 ms. **Theme Accent**, **Custom**, and **Multicolor** are also available. Missing or unreadable artwork falls back to the active theme accent. Artwork colors are confined to the visualizer; primary controls follow the selected theme.
- **Settings → Audio** provides the visualization toggle and the same options. EQ, presets, and visualizer preferences are persisted in the native settings file, including upgrades from 0.1.0 and 0.2.0.

**Audio Info** separates Navidrome's source-file metadata from facts observed in received FLAC/MP3 headers. A requested MP3 bitrate is a ceiling, not a measured bitrate. MP3 bitrate is labelled as a frame value because it can vary. Missing information is explicitly unavailable. The AudioContext sample rate describes processing, not the source file. Web Audio and the Windows shared audio device may resample; no bit-perfect output is claimed.

## Speed, pitch, and reverb

**Speed & Pitch** is available in the Audio panel and expanded Now Playing. The footer shows the current speed. The range is 0.50×–1.50× in 0.05 increments, with Slowed 0.80×, Normal 1.00×, Sped Up 1.25×, and Reset. Pitch follows speed by default. Preserve Pitch enables WebView2's supported media-element time stretching. Both existing elements receive the same settings, without stream reloads. Seeking, pause/resume, repeat, and queue navigation continue using the existing engine.

Reverb uses four damped feedback combs after EQ and before the analyser. Small Room and Ambient change delay/decay behavior; the wet/dry control is independent of speed and EQ. Reverb is off by default. It reserves 3 dB of headroom and uses soft peak protection; EQ preamp remains available. Reset disables reverb. The bypass path is unity when reverb is off.

Automated tests cover media bindings and real rendered reverb/EQ samples. Actual audible pitch behavior and pitch preservation in the installed WebView2 runtime remain Windows acceptance checks; they have not been listened to in this build environment.

## Fullscreen, backgrounds, and themes

Use **Fullscreen** in the footer, double-click player artwork, or press the configured shortcut (F11 by default). Escape closes an active overlay first, then exits fullscreen. The expanded-player button remains available separately. Fullscreen changes the native window state and view; it does not own or replace the playback engine.

Settings is organized into **Appearance**, **Player**, **Audio**, **Integrations**, and **Advanced**. Player settings provides Minimal, Artwork, Spectrum, and Animated layouts, artwork size/radius/position, text alignment, visualizer position/height, secondary control visibility, and optional auto-hide. Pointer/keyboard interaction restores controls; active dialogs, sliders, and menus keep them visible. Saved custom presets retain background, layout, appearance options, and visualization settings without changing speed, EQ, or reverb.

Appearance offers Default, Album Artwork, Solid Color, Custom Image, and Animated Background. Native import validates PNG/JPEG/GIF data and copies it into the application's backgrounds directory. Original GIF bytes and animation are preserved. Fit, position, blur, brightness, dimming, saturation, and opacity update the preview immediately. Missing/corrupted files fall back gracefully. Limits: 20 MB, 4096 pixels per dimension, 400 GIF frames, and a bounded decoded frame budget.

GIF frame timing and canvas drawing run in a worker, outside React. Pause retains the current frame where ImageDecoder/OffscreenCanvas are available. Hidden/minimized views stop animation; reduced-motion mode displays a still frame. The fallback uses native GIF image animation, and a static poster while paused. No GIF is replaced with a static file on import.

Rubix Amber, Graphite, Midnight, and Forest share centralized CSS tokens. Custom themes support creation, editing, renaming, duplication, deletion, JSON import/export, and reset. Text/accent contrast and hex colors are validated. Valid changes preview instantly; invalid imported content is rejected rather than executed. The custom theme visualizer color is available in Visualizer → Custom → Use theme color. Artwork remains the default visualization color mode.

Advanced settings can import/export nonsensitive preferences or reset them. These operations preserve the existing Navidrome server and OS credentials. Background references are device-local; moving a settings JSON to another PC does not copy the image files. Windows autostart remains managed separately.

## Discord setup

Rich Presence defaults to **Off**. In Settings → Integrations, enter a real Discord application ID. Create an application named Rubix Player in the Discord Developer Portal and upload the supplied Rubix icon (`src-tauri/icons/app-icon.png`). An uploaded asset key is optional; otherwise Discord uses the application icon. No application ID has been invented or bundled with this source.

The native service uses Discord's documented desktop IPC, acknowledges updates, handles ping/pong, reconnects with bounded backoff, and clears presence on stop, disable, and exit. Playback never waits for Discord. It sends only selected title/artist/album strings, status, and timing; private server addresses, tokens, file paths, and authenticated cover URLs are excluded. Missing artist/album values are omitted. Timestamps account for speed and are removed while paused. Local/private album covers are not published; the registered application icon is the supported fallback.

Protocol tests pass against real framed local streams. A live Discord desktop session, registered application, icon, and profile display have not been verified here.

## Metadata drafts and external editing

Right-click a track and choose **Edit metadata**. The dialog loads existing tags, marks missing fields, and accepts local JPEG, PNG, or WebP artwork with a preview. **Export metadata draft** opens a native save dialog and creates a ZIP containing:

- `metadata.json`: exact original and proposed values, track ID, and descriptive server path.
- `tags.tsv` and `mp3tag-format.txt`: an import row and format string for Mp3tag.
- `cover.png`, when artwork is available, and step-by-step instructions.

**Exporting does not modify audio files or server metadata.** Navidrome's Subsonic API cannot perform general tag editing. No local-file editing service is enabled, and Rubix never resolves or opens a source path from the server.

To apply a draft, back up a writable local copy of the correct music file, open it in an external tag editor, import the text tags, embed the supplied artwork, and save. The export instructions explain filename matching and what to do when Navidrome omits a path. Then request a library scan in Navidrome and use **Refresh library** in Rubix. Rubix does not initiate a rescan on export, because no source file has been changed. Do not point an external editor at a read-only server mount.

See [audio and metadata implementation details](docs/ARCHITECTURE.md).

## Source structure

| Directory                                 | Responsibility                                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/components/`                         | Album cards, virtualized tracks, controls, context menus, queue, dialogs                           |
| `src/pages/`                              | Connection, library, search, playlist, Settings, Now Playing views                                 |
| `src/layouts/`                            | Sidebar and native title bar                                                                       |
| `src/services/navidrome/`                 | Typed IPC boundary and OpenSubsonic methods                                                        |
| `src/services/playback/`                  | Audio lifecycle, shared Web Audio graph, analysis, queue, preloading, MediaSession                 |
| `src/services/artwork/`                   | Asynchronous palette extraction, cache, and color selection                                        |
| `src/stores/`                             | Application, playback, and dialog state                                                            |
| `src/hooks/`, `src/types/`, `src/styles/` | Shared hooks, types, and design system                                                             |
| `crates/rubix-core/`                      | Networking, token authentication, settings, media bridge/header inspection, atomic metadata export |
| `src-tauri/`                              | OS credentials, IPC commands, tray, startup and window persistence, installers                     |
| `tests/`, `e2e/`                          | Connection UI tests and browser tests; fixtures exist only in tests                                |

See [architecture](docs/ARCHITECTURE.md) for security boundaries, caching, playback behavior, and a future native output backend.

## Test

```powershell
npm run check
cargo test -p rubix-core --locked --lib
npx playwright install chromium
npm run test:e2e
```

The browser suite injects the IPC boundary and streams generated test tones through the real browser audio decoder. It does not contact a user's server. The Rust HTTP integration tests exercise the real network client and loopback proxy against a local test server. Neither replaces testing a packaged Windows application against a live Navidrome server.

DSP tests render real PCM through the production graph with `web-audio-engine`; they verify gain, bypass, headroom, volume, FFT, and waveform samples. UI tests cover preference writes, presets, metadata prefilling, and export failures. See [the validation matrix](docs/STATUS.md) for results and limits.

## References

- [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
- [Tauri Windows installers](https://v2.tauri.app/distribute/windows-installer/)
- [OpenSubsonic endpoints](https://opensubsonic.netlify.app/docs/endpoints/)
- [Subsonic authentication](https://subsonic.org/pages/api.jsp#authentication)
- [Discord desktop RPC](https://docs.discord.com/developers/topics/rpc)
- [Web Audio API](https://webaudio.github.io/web-audio-api/)
- [Mp3tag text import](https://docs.mp3tag.de/converters/import-tags-from-text-files/)

Third-party packages retain their own licenses. Inter is bundled locally through Fontsource and is available under the SIL Open Font License.
