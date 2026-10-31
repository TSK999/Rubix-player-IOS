# Rubix Player iOS — milestone 1

This target bundles Rubix's mobile navigation, themes, startup and settings in a Capacitor WKWebView. The Swift bridge stores ordinary settings, imports/exports JSON documents and supplies the first controllable view's saved colors. It is an installation build: native sign-in, library networking, playback, queue, downloads and background audio are not implemented yet. Their controls are not simulated.

**Local implementation handoff status: IPA NOT BUILT.** The implementation environment is Linux, without Xcode or a macOS runner. Swift compilation, signing, installation and iPhone testing remain unverified. A successful frontend build is not a device build. See `IOS_TESTING.md` for actual results.

## Baseline and targets

`IOS_BASELINE.json` records hashes of the source snapshot made before adding Capacitor. The deliverable includes `baseline/Rubix_Player_0.3.0_iOS_baseline.zip`, SHA-256 `1a85287c6913827762a51fdaa4884cfb48814c9ad36e0370cf68fadecdeb362a`. The accessible workspace was older than the final correction archive; the recorded corrections were reapplied and all 91 baseline frontend tests passed before iOS changes. This is a reproducible restored baseline, not a claim that an inaccessible archive was fetched or compared byte for byte. The earlier Windows EXE/NSIS/MSI and 30 Rust/21 browser passes are user-reported.

| Target  | Entry/build                                            | Backend                             |
| ------- | ------------------------------------------------------ | ----------------------------------- |
| Windows | `src/App.tsx`, `npm.cmd run desktop:build`             | Existing Tauri/Rust                 |
| Web     | `src/mobile/MobileApp.tsx`, `npm.cmd run web:build`    | Existing Node proxy                 |
| iOS M1  | `src/platforms/ios/IOSApp.tsx`, `npm.cmd run ios:sync` | Native `RubixShell` settings bridge |

`VITE_PLATFORM=ios` is selected by the dedicated Vite configuration. iOS commands cannot fall through to the browser or Tauri adapter. The iOS entry does not import the browser playback engine. Desktop/web remain separate builds.

## Pinned build environment

| Component                                | Selection                                                                     |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| Capacitor core, CLI, iOS                 | Exactly 8.5.3 in package.json and package-lock.json                           |
| Native runtime                           | capacitor-swift-pm 8.5.3, revision `4c7f346d16196e21fbe23d4a7a6fc7af62af6742` |
| Node                                     | 24 in CI; Capacitor 8 requires at least 22                                    |
| Package manager                          | npm; use `npm ci`                                                             |
| Native dependencies                      | Swift Package Manager; no CocoaPods                                           |
| macOS runner                             | Explicit `macos-15`                                                           |
| Xcode                                    | Explicit 26.2 at `/Applications/Xcode_26.2.app`                               |
| iOS deployment target                    | 15.0                                                                          |
| Project / target / shared scheme         | `ios/App/App.xcodeproj` / `App` / `App`                                       |
| Display name / default bundle identifier | Rubix Player / `com.rubix.player`                                             |
| Marketing version                        | Existing 0.3.0; desktop version is unchanged                                  |
| iOS build number                         | Separate positive integer; GitHub run number in CI                            |

The bundle identifier matches the existing application identity rather than the example identifier in the request. Keep it consistent for updates. `RUBIX_IOS_APP_ID` can override it during preparation if your signing setup requires another identifier; changing it can create a different application/data container. Change CI configuration deliberately once rather than per build. `ios/build-config.json` is the checked-in native build contract. The packager checks the real Xcode scheme/target and reads the actual product path from build settings; it does not guess a workspace or app filename.

Capacitor 8's requirements and selected release were checked against [official migration documentation](https://capacitorjs.com/docs/updating/8-0) and the [8.5.3 release](https://github.com/ionic-team/capacitor/releases/tag/8.5.3). The selected Xcode is listed in the [macOS 15 arm64 image inventory](https://github.com/actions/runner-images/blob/main/images/macos/macos-15-arm64-Readme.md). Runner images change: the workflow fails explicitly if that Xcode is removed, records the actual image/tool versions, and never silently substitutes a toolchain. The iPhone 16's installed iOS version remains unknown; the SDK version does not identify the phone's OS.

## Prepare on Windows

Open PowerShell in the **rubix-player directory containing package.json**, not its enclosing download folder:

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run web:build
npm.cmd run web:test
npm.cmd run ios:sync
npm.cmd run ios:verify
```

`ios:sync` builds `dist-ios`, prepares the existing native project, runs Capacitor sync and restores the exact Swift dependency lock. These steps work without Xcode. Do not run `cap add ios` again or replace the checked-in project: it contains the real view controller and Swift bridge. `ios:verify` checks bundled assets, exact icon hashes, early theme script, native source references, dependency pins and the absence of browser audio/service-worker code. It does not compile Swift.

For frontend development, `npm.cmd run ios:dev` serves the native-target assets. A normal browser intentionally shows an actionable bridge-unavailable startup state; it does not silently create a web player. Use the existing web target to develop the complete browser player. Do not set Capacitor `server.url` for production. The iOS bundle contains its fonts, logo, CSS and JavaScript and opens offline.

## Run the macOS workflow

Commit the **contents of rubix-player as the private repository root**, including `.github/workflows/build-ios.yml`, `ios/`, lockfiles, scripts and docs. Do not upload only a source ZIP: Actions needs the extracted workflow and project files in the repository. Do not commit node_modules, build output, credentials, private configuration or music.

In that repository's **Actions**, select **iOS unsigned device build**, choose **Run workflow**, and enter the source branch, tag or commit in `ref`. The workflow must exist on the default branch for the manual trigger to appear. The project is being published to https://github.com/TSK999/Rubix-player-IOS. The latest Actions run and its build report are authoritative for remote compilation and artifact status. An explicit push to the dedicated `build/ios-unsigned` branch also requests this workflow, supporting GitHub clients without a dispatch action. Ordinary main-branch commits remain manual.

The first job runs the shared frontend checks, Rust core suite, web server suite, all desktop Playwright regressions, iOS preparation/isolation checks and validator tests. The macOS job checks out the exact tested commit, repeats locked iOS preparation, runs the native Swift preferences tests, resolves pinned packages, then builds Release with the physical-device SDK and `generic/platform=iOS` destination. Signing is disabled; no Apple credentials are needed.

After a successful run, download the artifact named `RubixPlayer-iOS-unsigned-<run-number>`. Its expected contents are:

```text
RubixPlayer-0.3.0-<run-number>-unsigned.ipa
RubixPlayer-0.3.0-<run-number>-unsigned.ipa.sha256
build-report.json
reports/
```

These are workflow output patterns, **not existing artifacts from this implementation session**. On the runner they are written beneath `ios-build/`. The complete application is copied into `Payload/<actual-product>.app`; `ditto` preserves bundle resources, frameworks and executable permissions. Validation checks the main binary and embedded frameworks for physical iOS Mach-O platform 2, not just arm64, checks identity/version/deployment target, bundled assets and permissions, and rejects embedded provisioning profiles. The report contains the actual SHA-256, source commit, product, toolchain and test results only after validation succeeds.

Extract the downloaded Actions artifact ZIP on Windows; pass the **inner IPA** to your signing workflow. See `IOS_SIGNING.md`. GitHub private-repository jobs consume included allowances and can incur compute/storage charges; artifacts are retained for seven days. See [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

## Services and startup

No Windows service, port, DNS, Tailscale or VPN configuration is changed. AdGuard remains on 80, Navidrome on 4533 and Rubix's Node server on 3000, with existing private HTTPS access on 8443. Enter the existing `https://<machine>.<tailnet>.ts.net:8443` origin in iOS Settings. M1 validates/saves the address but does not claim connectivity. `127.0.0.1` would mean the iPhone and is rejected.

The system launch storyboard is static charcoal. The custom controller loads one bounded native preferences record, applies its resolved background to WKWebView and injects settings at document start. The original parser-blocking theme script then colors the existing animated splash before its markup renders. Native and React colors are saved together from the existing theme resolver. Image/GIF settings use their saved color fallback, not animated wallpaper. Custom accents do not replace the background. No saved/invalid record uses the shared default preset.

Only assets/settings operations run at startup; there is no fake connecting/ready status or audio-session activation. The bridge is bounded by eight seconds with a real Retry action. The original entrance completes before dismissal, without adding a fixed five-second delay. OS-controlled launch frames cannot read arbitrary saved theme colors; no claim is made that they can. See [Apple launch-screen guidance](https://developer.apple.com/documentation/xcode/specifying-your-apps-launch-screen).
