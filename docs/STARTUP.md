# Desktop startup animation

This update extends the existing 0.3.0 Tauri/React application. It uses the
original `src-tauri/icons/app-icon.png` without changing its bytes, colors,
transparency or proportions. The lowercase wordmark is **rubix player**.
The reference MP4 is not bundled or played by the application.

## Reference measurements and presentation

The attached reference is 1920 × 1080, 30 fps, 150 frames / 5 seconds. Frame
inspection and pixel sampling show a first logo reveal at about 0.27 seconds,
first text at about 0.40 seconds, then a gradual right-to-left text reveal.
The logo is almost settled at 2.4 seconds and text at about 2.6 seconds.
The remainder holds the completed lockup. Its sampled navy is #1B3C57;
the requested saved-theme behavior replaces that reference color.

The native CSS entrance starts the logo at 200 ms and the wordmark at 400 ms.
The icon uses a diagonal reveal; letters fade in a reverse stagger while the
wordmark reveals from the right. The centered horizontal composition uses
approximately 32% of viewport height for the icon, 15.6% for the wordmark font,
and 2.2% for the gap, with width limits for smaller windows. The existing Inter
700 face provides the reference's bold lowercase style. The added status sits
below the lockup without shifting its center. No logo rotation, recoloring,
wallpaper, marketing copy or percentage counter is added.

The entrance lives in initial HTML/CSS, so it precedes React and is not mounted
again on state changes, routes or a startup retry. React controls only status,
actions and dismissal. Completion awaits the real finite CSS animations,
including the subtle status appearance. Fast startup therefore holds the
essential reveal, not the entire five-second reference. Longer work keeps the
completed lockup visible. The exit crossfade takes 280 ms. Reduced motion
disables the entrance and exit motion; it does not impose the entrance delay.

The geometry, font match, animation and compositor behavior still require
visual comparison in the packaged Windows application. They were not rendered
in this workspace: its Chromium process exits before opening a page.

## Saved theme before the first visible window

`Config::load` reads the existing application `settings.json` from Tauri's
application data directory. Native startup resolves the active theme before
creating the visible main window. The config's `create: false` prevents an
automatic default-color window. The existing main-window configuration and
label are reused through Tauri's supported `WebviewWindowBuilder::from_config`.
Its native window/WebView background receives the resolved saved color.

The same loaded, non-secret preferences and resolved launch colors are injected
before parsing the local document. A small local parser-blocking script sets
the document tokens before the splash markup and main module. Main theme sync
also reads these preferences while the usual snapshot is pending, avoiding an
intermediate reset to the default theme. The normal interface is prepared
behind the splash and becomes visible during its fade.

Preset color definitions are shared data in `src/services/theme/presets.json`,
consumed by React and Rust. Custom themes come from the normal appearance
preferences. An accent-only edit does not derive a new background. Solid,
image and animated background modes use their existing saved `background.color`
as the splash color. The splash never loads the wallpaper/GIF. Foreground text
uses existing theme colors when they provide 4.5:1 contrast; otherwise it uses
a readable dark/light foreground. The logo remains unchanged.

Normal appearance changes already persist through `save_preferences` and the
atomic `Config::save`; the next launch reads that same file. There is no
separate splash theme setting, theme file, localStorage copy or credential
store. Invalid/missing config uses the existing default Rubix Amber theme.
Window-state restoration retains size/position/maximization/fullscreen behavior
but does not restore a hidden visibility flag over the startup window.

## Actual work and failures

- Assets: wait for the actual logo decoding and the local font. A slow optional
  font can fall back; a logo failure offers a retry.
- Settings: apply the preferences read by native startup, then use the existing
  `bootstrap` IPC command to restore the keyring-backed connection.
- Connection: reuse the existing Subsonic authentication and HTTP client. Ping
  has up to two six-second attempts, with a 400 ms retry backoff. Authentication,
  permission and redirect failures are not retried. Native events report actual
  attempts. An outer 16-second IPC guard provides an actionable error if native
  IPC or credential access stalls.
- Audio: call the existing player initializer once, applying volume/effects and
  restoring its supported recent history. AudioContext creation/unlocking stays
  in the existing first-play path. Startup neither autoplays nor creates a
  second audio pipeline. Desktop queue/session persistence is not added; no
  status claims to restore a queue that the desktop app does not save.
- Library: warm the existing Home queries through the same query client and
  native cache. These startup calls have eight-second native deadlines and no
  extra query retries. Existing cached data is retained. Ordinary later library
  operations retain their previous request behavior.
- Completion: `Ready` is used only after an actual connected snapshot and
  successful library preparation. A first launch instead says `Connect to
  Navidrome`. A connection failure says `Unable to connect to Navidrome`, then
  opens the existing disconnected view. Library failures show a warning and
  continue into the normal library view. Real warnings get a short readability
  hold and a Continue action; they never become a false `Ready`.

Critical errors expose Retry startup. A missing main bundle has a separate
20-second asset watchdog with Reload application, so failure before React does
not leave an indefinite loader. This is error detection, not a status cycle.
The coordinator's launch promise is shared across Strict Mode effect replay;
listeners, finite timers and exit subscriptions are cleaned up. Page teardown
aborts the frontend waits. Native network work has its own bounded deadlines.

## Validation and Windows build

The desktop production frontend build, test/E2E TypeScript compilation and
full frontend suite pass in this workspace. The mobile production build also
passes; its HTML omits the desktop splash, retaining the mobile keyboard fix.
See the package's verification logs and `release-startup-info.json` for final
counts and artifact hashes.

| Startup case | Expected color/behavior | Local coverage |
| --- | --- | --- |
| Default / Rubix Amber | #191919 | Unit checks pass |
| Midnight (existing blue preset) | #111820 | Unit checks pass |
| Graphite | #191B1D | Unit checks pass |
| Forest | #141B17 | Unit checks pass |
| Custom theme background | Exact saved color, e.g. #101318 | Unit checks pass |
| Custom accent only | Existing theme background | Unit checks pass |
| Image / GIF background | Saved fallback color, readable text, no wallpaper | Unit checks pass |
| Missing / invalid saved theme | Default background | Unit checks pass |
| Pending / failed connection | No false Ready; disconnected/error recovery | Unit checks pass |
| Strict Mode / rerender | One bootstrap/player initialization; entrance retained | Unit checks pass |
| Reduced motion | No imposed entrance or exit delay | Unit checks pass |
| Native Windows first frame / animation match | Same saved color from HWND through the UI | Pending Windows |

Rust tests cover shared preset/custom resolution, wallpaper/text contrast,
canonical settings persistence/default recovery and absence of credentials in
the injected payload. Browser tests cover the theme matrix, document frame
colors, route changes, reduced motion and absence of a startup AudioContext.
These tests are included but **not executed here**: Rust/Cargo and a Windows
host are unavailable; Chromium cannot launch in this workspace. No updated
Windows executable or installer is included or claimed to be tested.

On a Windows development machine with the project's Rust toolchain, Node.js
and Microsoft C++ build prerequisites installed, open PowerShell in the source
`rubix-player` directory:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Build-Startup.ps1
```

This runs npm installation, frontend checks, native tests/checks, browser tests
and NSIS/MSI packaging, stopping at a failed command. Output is under
`target\release\rubix-player.exe` and `target\release\bundle`. The existing
Windows CI workflow includes the new tests. `-SkipBrowserChecks` is an explicit
option for machines without a usable browser; it does not skip native checks.

For packaged acceptance, quit Rubix completely through its tray menu between
launches. Test every color case above using the ordinary saved settings,
including a light custom background. Record the first frames and compare the
entrance to the supplied reference, allowing the requested icon/wordmark and
saved-theme substitutions. Repeat with Navidrome online, stopped, and wrong
credentials. Confirm the warning/disconnected view and retry; then verify
playback, EQ, seek, queue and ordinary navigation. Confirm returning from the
tray and changing pages do not replay the entrance.

Primary API references:
[Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows),
[Tauri window configuration](https://v2.tauri.app/reference/config/#windowconfig),
[WebviewWindowBuilder](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html),
[window-state flags](https://docs.rs/tauri-plugin-window-state/latest/tauri_plugin_window_state/struct.StateFlags.html).
