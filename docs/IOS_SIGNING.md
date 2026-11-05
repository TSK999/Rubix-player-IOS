# Signing and installation

**Not tested:** no device IPA has been built here, no Apple signing was performed, and no iPhone installation was attempted. Impactor 2.6.0 compatibility with this Capacitor 8/device-SDK build remains unknown. The iPhone 16's exact installed iOS must be recorded during first-device testing.

Compilation, unsigned packaging, signing/provisioning, installation and device acceptance are separate stages. An unsigned IPA cannot run on an ordinary iPhone. The macOS workflow deliberately uses `CODE_SIGNING_ALLOWED=NO`, `CODE_SIGNING_REQUIRED=NO`, empty identity/team and no signed export. It requires no Apple Account password, certificate, private key or provisioning profile.

1. Download a successful `RubixPlayer-iOS-unsigned-<run-number>` Actions artifact to Windows and extract its ZIP.
2. Read `build-report.json`. Confirm the source revision, bundle identifier, iOS minimum version and device-platform validation. Confirm all required checks passed.
3. Verify the inner IPA against the adjacent checksum file:

   ```powershell
   Get-FileHash -Algorithm SHA256 .\RubixPlayer-0.3.0-<run-number>-unsigned.ipa
   ```

4. Pass that IPA to your existing signing/install setup. This project does not invent Impactor-specific controls or assume its support for the SDK, embedded frameworks or provisioning requirements.
5. Record the actual signed bundle identity, signing profile expiration, phone OS, installer version and resulting error/success. Do not publish passwords, tokens, certificates, profiles or device identifiers.

Development-installed applications may require Developer Mode under **Settings → Privacy & Security → Developer Mode**, a restart, and on-device confirmation. If that option is unavailable, follow Apple's device guidance and the signing tool's actual device-pairing requirements rather than changing VPN/DNS settings. See [Apple Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device) and [running on a device](https://help.apple.com/xcode/mac/current/en.lproj/dev5a825a1ca.html).

Apple's [Personal Team documentation](https://developer.apple.com/help/account/basics/about-your-developer-account) describes provisioning profiles expiring seven days after issuance. Refreshing signing/provisioning is separate from rebuilding unchanged application code. Do not guarantee that a specific third-party refresh preserves the application container until tested with the same identifier/team and an actual update. Uninstalling the application or changing its effective identity can remove or separate settings and, in later milestones, downloads.

The initial target requests no push, iCloud, VPN, CarPlay, app extension or background-audio capability. M3 needs no microphone permission and activates its playback audio session only on Play. Only the audio background mode is enabled; lock-screen behavior still needs physical-device testing.

For an install failure, retain the exact error and the build report. Diagnose bundle identity/profile match, device eligibility and OS minimum, executable/platform type, entitlement support, and signatures of embedded frameworks. Do not conceal an error by renaming a simulator bundle or stripping required frameworks. A successful signature alone does not prove launch or playback; complete the device checklist in `IOS_TESTING.md`.
