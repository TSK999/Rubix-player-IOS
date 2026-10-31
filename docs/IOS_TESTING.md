# iOS validation record

Implementation environment: Linux, Node 24.22.1, npm 11.9.0. No Xcode, Swift compiler, Cargo, PowerShell or physical iPhone is available here. Capacitor 8.5.3 preparation/sync runs without Xcode; native compilation does not.

## Automated status

| Check                                                 | Status / evidence                                                                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline frontend before Capacitor                    | Passed: 91 tests, 21 files; saved source snapshot and hashes in IOS_BASELINE.json                                                                                |
| Desktop frontend build and test TypeScript            | Passed locally after iOS implementation                                                                                                                          |
| Full frontend regression suite                        | Passed: 116 in 24 files; original 91 tests retained (LOCAL_VALIDATION.json and included log)                                                                     |
| New iOS bridge/startup tests                          | Passed: native gating, unsupported operations, endpoint validation, ordinary settings exports, theme imports, saved colors, bounded retry, Strict Mode singleton |
| New shell UI tests                                    | Passed: offline navigation/settings and late listener cleanup under Strict Mode                                                                                  |
| Web frontend production build                         | Passed locally                                                                                                                                                   |
| Node proxy/server regressions                         | Passed: 16; backend unchanged                                                                                                                                    |
| iOS frontend, Capacitor sync, static isolation checks | Passed locally; no hosted URL, web audio, Tauri, IndexedDB or service worker in iOS JS                                                                           |
| IPA validator unit tests                              | Passed: six synthetic Mach-O cases including rejection of arm64 simulator; synthetic headers are not app artifacts                                               |
| Swift PreferencesStore tests                          | Not run here; macOS workflow runs six native tests before device compilation                                                                                    |
| Rust core / Tauri check / Windows packages            | Not rerun here; no Rust/Windows toolchain. Prior 30 Rust and Windows success are user-reported                                                                   |
| Playwright                                            | Local browser launch blocked by Chromium SIGTRAP before page/test execution. No E2E pass claimed. All 21 original desktop cases remain mandatory in workflow     |
| Xcode device build / unsigned IPA                     | NOT BUILT; macOS workflow has not run                                                                                                                            |
| Signing / Impactor 2.6.0 / iPhone 16 launch           | NOT TESTED                                                                                                                                                       |

The final source package includes a machine-readable local result record and logs. No assertions, tests or timeouts were removed to hide a failure. The workflow writes new actual test counts/source SHA only after its commands pass. A runner failure stops device packaging and retains available logs.

## Reproduce checks

On Windows use `npm.cmd`; on macOS/Linux use `npm`:

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run web:build
npm.cmd run web:test
npm.cmd run ios:sync
npm.cmd run ios:verify
npx.cmd playwright install chromium
npm.cmd run test:e2e
```

Python validator tests: `python -m unittest discover -s scripts/ios -p "test_*.py" -v`. Swift/Xcode steps belong to the macOS workflow described in IOS_BUILD_WINDOWS.md. The existing Windows `scripts/windows/Build-Startup.ps1` remains the Windows packaging gate; iOS preparation never invokes it or claims new Windows binaries.

Theme tests run the actual parser-blocking script with the native payload for amber, graphite, midnight, forest, custom background, custom accent, image/GIF fallback and invalid configuration. Existing startup theme tests cover missing configuration and accessibility. These check color resolution and handoff, not a photographed iPhone launch. First-frame appearance on a physical device remains unverified.

## Physical-device record — all Not tested

Record the source commit, IPA SHA, signing result/identity, app build, iPhone model and **actual installed iOS version**, network, output route and duration for each result. Change a row to Passed/Failed only after observing it. M1 launch/signing is the gate before expanding native playback.

| Acceptance item                                                                            | Status     | Environment / milestone                   |
| ------------------------------------------------------------------------------------------ | ---------- | ----------------------------------------- |
| Sign, install, launch, correct actual logo/name                                            | Not tested | iPhone 16, OS unknown; M1                 |
| Relaunch offline; Home/Search/Library navigation and usable settings                       | Not tested | M1                                        |
| Default/blue/amber/other preset, custom background/accent, image/GIF color fallback        | Not tested | M1; static OS launch is charcoal          |
| No saved settings, corrupt settings, Retry and reduced motion/VoiceOver/text size          | Not tested | M1                                        |
| Native settings import/export excludes credentials; cancel/picker return behaves correctly | Not tested | M1                                        |
| Same-identity signing refresh preserves settings                                           | Not tested | M1; do not uninstall to test an update    |
| Actual sign-in over Wi-Fi/cellular through existing Tailscale endpoint                     | Not tested | M2 not implemented                        |
| Actual MP3 and FLAC, download-before-play progress, seeking and original duration          | Not tested | M2 not implemented                        |
| Queue, next/previous, shuffle/repeat, persistent native state reconciliation               | Not tested | M2–3 not implemented                      |
| Multiple automatic locked transitions, including next uncached track                       | Not tested | M3 not implemented                        |
| Lock screen/headphone seek/play/pause/track controls and truthful metadata                 | Not tested | M3 not implemented                        |
| Headphone removal, calls, interruptions, Bluetooth/AirPlay/output changes                  | Not tested | M3 not implemented                        |
| EQ, preamp/headroom, coupled speed/pitch, preserved pitch and reverb while locked          | Not tested | M4 not implemented; measure output signal |
| Real native waveform/spectrum, artwork palette, hidden-view event suspension               | Not tested | M4–5 not implemented                      |
| Server unavailable, network loss, session expiry, recovery without secret leakage          | Not tested | M2–3 not implemented                      |
| Offline downloads, restart, separate server/account caches and signing refresh             | Not tested | M5 not implemented                        |
| Sustained listening, memory/CPU/heat and audible gap measurements                          | Not tested | M6                                        |

Do not proceed from one locked song to a claim that native audio is complete. Installation, native source acquisition, effects, background queue ownership and system controls each require their own evidence.
