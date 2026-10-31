# Rubix Mobile verification

This records the mobile extension/keyboard update. The subsequent desktop
startup feature changes native startup source and shared theme resolution;
see [STARTUP.md](STARTUP.md) for its current validation and Windows build status.

## Executed in this workspace

Keyboard-update checks: **68 frontend tests across 19 files passed**. The
unchanged Node server/supervisor suite previously passed all 16 tests and was
not repeated for this UI change. Both desktop and mobile production frontend builds and the
complete test/E2E TypeScript compilation passed. All 73 service-worker precache
assets and manifest icon sizes were verified. The 75 native source/config files
and original Windows artifacts matched the supplied archive byte for byte.

- Desktop TypeScript/Vite production frontend compilation and original regression
  suite; native Rust files and supplied desktop binaries are byte-identical to
  the attached 0.3.0 source/archive.
- Browser production compilation, test TypeScript compilation and manifest/
  precache asset validation. Browser output contains no native Tauri modules.
- Frontend tests cover existing queue/audio DSP/credentials interface/theme/
  background behavior plus mobile one-element track navigation, live rate/pitch,
  queue clear preserving playback, settings tabs/Now Playing, preference
  isolation/validation, real PNG/JPEG/GIF signature handling, IndexedDB exact
  audio/background bytes and shipped service-worker offline routing/ranges.
- Native Node server tests run against a local HTTP Subsonic protocol fixture:
  token authentication, no secret reflection, cookie flags, exact origin/Host,
  CSRF, login rate limiting, endpoint/parameter/destination allowlists, source
  path stripping, actual streamed bytes, MIME observations, HEAD and 200/206/416,
  redirects, backpressure/early first bytes, disconnect cancellation, logout,
  offline range suffix/invalid cases, static confinement and symlink defense.
- Production supervisor tested in real child processes: start, duplicate
  rejection, forced child failure/restart, graceful IPC stop and lock removal.

Fixtures exist only in tests. Production starts server/index.mjs against the
configured Navidrome URL, default 127.0.0.1:4533. It never returns test music or
substitutes mock library results when the server fails.

## Not executed — do not treat these as accepted

- Actual Windows Task Scheduler installation, reboot recovery, LOCAL SERVICE
  permissions, Node.exe startup/hidden-window behavior, Windows PowerShell CLI.
- User's running Navidrome/Docker/AdGuard endpoints or actual music library.
- User's Tailscale version/current Serve routes, HTTPS certificate issuance,
  private endpoint, tailnet ACLs or cellular connection.
- Actual iPhone Safari or installed Home Screen app, physical sound quality,
  pitch/EQ/reverb listening, lock-screen controls, calls/alarms/route changes,
  background track advance, GIF rendered frames or device CPU/battery.
- Browser end-to-end suites: Chrome-for-Testing download was unavailable, and
  the alternate Chromium binary exits SIGTRAP before creating a page in this
  restricted workspace. The desktop and mobile Playwright suites are supplied
  and typechecked, not claimed as passed.
- A new Windows native release build. Original 0.3.0 installer/executable are
  retained unchanged. Native Rust source was not modified or re-tested here.

## Device acceptance procedure

Run the setup commands in MOBILE_SETUP.md on the Windows host, then record:

| Check             | Expected evidence                                        | Status here                                         |
| ----------------- | -------------------------------------------------------- | --------------------------------------------------- |
| Existing services | AdGuard:80 and Navidrome:4533 still load                 | Needs Windows                                       |
| Server            | /health succeeds at 127.0.0.1:3000                       | Local production test passed; user host pending     |
| Startup/reboot    | Task running after reboot; health succeeds               | Needs Windows                                       |
| Private HTTPS     | Actual ts.net:8443 health succeeds, no Funnel            | Needs tailnet                                       |
| Cellular          | iPhone Tailscale + Safari can sign in/browse/play        | Needs iPhone                                        |
| PWA               | Add to Home Screen, standalone launch and sign-in        | Needs iPhone                                        |
| Library/search    | Actual albums/artists/tracks/playlists/favorites         | Needs actual Navidrome                              |
| Playback          | MP3; supported FLAC; seek, queue, repeat, shuffle        | Lifecycle/protocol tested; device pending           |
| Effects           | Hear speed/pitch, EQ/bypass, reverb; actual FFT/waveform | DSP tested; listening/device pending                |
| Background        | Lock, next track, interruptions and route changes        | Needs iPhone; try Compatibility if needed           |
| Offline           | Download, disconnect network, reopen, play/seek/remove   | Worker/bytes tested; device pending                 |
| Appearance        | Theme/background persistence, visible GIF frame changes  | Persistence tested; device pending                  |
| Performance       | Stable playback, scrolling, reasonable energy use        | Needs real-device measurement                       |
| Desktop           | Navidrome/audio/fullscreen/themes/Discord unchanged      | Frontend regression passed; Windows runtime pending |

Mobile browser E2E commands (a development/test machine with a browser):

```powershell
npm.cmd ci
npm.cmd run web:build
npx.cmd playwright install chromium
npm.cmd run web:test:e2e
```

Stop the running Rubix task before running supervisor/browser integration tests on port 3000. The supervisor test reports a skip if that port is occupied; it never stops an existing service. Windows may also require Developer Mode or elevation for the symlink edge check.

This starts the explicitly labelled test protocol fixture on loopback:3000.
It refuses to reuse an existing server; do not run it against the production
startup task's occupied port. Desktop E2E remains `npm.cmd run test:e2e`.

The final package includes machine-readable release-mobile-info.json with the
final executed test counts, build results and artifact hashes.

## Windows PowerShell help-output fix

User-reported installation succeeded on Windows; Configure-Tailscale stopped
while reading help from Tailscale 1.104.2. The setup script now scopes Continue
only to help capture and converts native ErrorRecords into strings before they
return to the outer Stop scope. No Serve checks or mutations were bypassed.
The change was inspected here; Windows PowerShell 5.1 execution and the final
user-host Serve/HTTPS health check remain pending. The existing application
builds/test counts above were not rerun for this script/document-only change.

## Mobile spacing update

Reviewed the user-provided iPhone screenshot: a status-bar-sized unused strip
below navigation and a Home album grid consuming the visible library area.
Changed only the mobile shell/spacing, Home section layout and album labels.
Shared desktop/native/audio behavior is retained. Desktop production frontend,
all 56 frontend tests and test TypeScript compilation passed for this update.
The mobile production build also passed. Geometry and scrolling still require
confirmation on the user's iPhone; this environment cannot launch a browser.
The unchanged server/supervisor suite was not repeated for this visual update.

The rebuilt service-worker asset list contains 73 verified files. The
compiled stylesheet contains the standalone viewport and horizontal Home row
rules. All 75 native source/config files and supplied desktop binaries
still match the original archive.

## Keyboard dismissal recovery

The user reports that opening Search raises the keyboard and the layout stays
shortened/shifted after it disappears. The mobile shell previously had no
keyboard lifecycle handling. It now uses the actual visual viewport only while
an editable field and a significant height reduction indicate an open keyboard.
On blur it removes that override even if the visual viewport remains stale.
Document offsets are reset on animation frames and bounded 120/350/700 ms
follow-ups; results/library scroll containers are not reset. There is no idle
polling or continuous animation loop. A CSS full-height probe stays independent
of the temporary keyboard override. The standalone large-viewport fallback
remains in place.

Eleven viewport regression tests exercise stale height after blur, late scroll
offsets, dismissal without blur, reading dimensions after an early resize,
focus transfer, portal dialogs, navigation taps, pinch zoom, rotation/resumption,
listener/timer cleanup and absence of VisualViewport. One additional mobile
integration test checks Search submit/IME handling, query retention and results.
All 68 frontend tests, test TypeScript compilation, and the desktop/mobile
production frontend builds passed. The existing playback tests pass with no
audio-engine changes.

Actual iPhone keyboard animation, hit targets and restored geometry still need
confirmation. Browser launch remains unavailable in this workspace; unit tests
simulate the viewport events rather than running a native software keyboard.
On device, repeat Search → type → Search/Done → Home, including scrolling,
rotation and returning from the background. These checks do not require
removing the installed PWA or clearing downloads/settings.
