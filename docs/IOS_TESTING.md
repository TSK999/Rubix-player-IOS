# iOS testing — milestone 2

`build-report.json` in each successful Actions artifact records the exact source
commit, actual test counts, toolchain, physical-device binary validation, IPA
size and SHA-256. A frontend build alone does not prove native compilation.

Historical M1 run [41228865443](https://github.com/TSK999/Rubix-player-IOS/actions/runs/41228865443)
passed 116 frontend, 30 Rust, 21 Playwright, 16 server, six native preferences and
six Python validator tests, and generated a validated unsigned device IPA.
These are historical counts; consult the current run report for M2.

M2 adds native proxy cookie/CSRF/restore/expiry/cancellation tests, real native
URLSession disk-download/progress/limits/cleanup tests, cache isolation/eviction,
real MP3/FLAC decoding and measured 220/330 Hz AVAudioEngine output, source seeking,
paused duration, repeated track changes with one source, completion-driven queue
advance and paused persistence without autoplay. Browser/React tests retain the
existing suites and add native commands, compact state, stale reply rejection,
account changes, real shared Home actions, Strict Mode and startup failure states.

The macOS packager requires all 19 native Swift tests before device compilation.
The workflow also requires all frontend, Rust, desktop Playwright and Node server
regressions. No skipped cases, weaker assertions or enlarged timeouts hide errors.
Failure stops packaging and retains logs. Native tests use fixtures and a memory
vault; they do not claim access to a real private server or Keychain signing setup.
AVAudioEngine offline rendering measures actual decoded output, not iPhone routes.
Offline queue tests use the native rendered-data completion callback. Device
playback uses the played-back callback, which accounts for actual output latency;
that hardware callback is not applicable to offline rendering. See Apple's
[callback documentation](https://developer.apple.com/documentation/avfaudio/avaudioplayernodecompletioncallbacktype/dataplayedback).

## Reproduce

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

On macOS: `swift test --package-path ios/RubixShellCore`.
Validator: `python -m unittest discover -s scripts/ios -p "test_*.py" -v`.
The six synthetic validator tests verify rejection rules; the actual IPA is
validated separately after Xcode compilation. iOS CI does not create a Windows EXE.

## Physical-device acceptance — not tested by CI

Record build/source SHA, IPA SHA, signing identity/result, actual phone OS,
network, audio route and duration. Real server address/credentials are not
available to CI. Never put passwords into repository fixtures.

| Check | Status |
| --- | --- |
| Signing, installation/update, launch, settings retention under same app identity | Not tested |
| Real logo/reveal, preset/custom backgrounds and image/GIF fallback on phone | Not tested |
| Private Tailscale sign-in, library and artwork over Wi-Fi/cellular | Not tested |
| Server MP3/FLAC, real download progress, pause/seek/resume and repeated track changes on phone | Not tested |
| Queue restore, cached offline playback, expiry/relogin and account separation on phone | Not tested |
| Headphones/Bluetooth/AirPlay, interruptions, background pause and foreground recovery | Not tested |
| Sustained listening, memory/CPU/heat and audible transition measurements | Not tested |

Background/system playback is M3; effects/analysis M4; permanent downloads M5.
None is claimed complete by this milestone.
