# Rubix Player Mobile — Windows and iPhone setup

This is the mobile extension of the supplied Rubix Player 0.3.0 project. The
React library/API, music models, queue, audio processing, visualizer, palettes,
Media Session and theme system are shared. Tauri's native features remain in the
desktop build. The browser build does not load a Tauri bridge or Discord.

The supplied `dist-web` is a production build. The web server uses only Node's
built-in modules; running it does not require npm packages, Rust or Cargo.
Windows Node.js **24 LTS or newer** is required. Rebuilding source requires npm.

## Install the Windows background server

Extract the complete ZIP to a normal directory. In **PowerShell as Administrator**,
change to its `rubix-player` directory and run:

```powershell
node.exe --version
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Install-Startup.ps1
Invoke-RestMethod http://127.0.0.1:3000/health
```

The task copies the production app, server, scripts and your installed Node.exe
into `C:\ProgramData\RubixPlayerWeb`. It creates the **Rubix Player Web**
scheduled task, running as the built-in **LOCAL SERVICE** account at startup.
It has read access to application files and write access only to its state/log
folders. Administrator access is required to install/update/stop the task.
No credentials are stored in its configuration or logs. The installation
contains code, not your music directory. Use this permanent installation;
do not point a startup task at a temporary Downloads folder.

Installation refuses an existing task or directory, avoiding overwriting unrelated files. Use Update-Web.ps1 from a newly extracted package for an existing deployment. If a first installation failed before creating the task, review its partial directory before retrying.

The listener is always `127.0.0.1:3000`. No all-interface bind or public listener
is provided. Node's supervisor restarts a failed child after three seconds;
Task Scheduler restarts a failed supervisor after one minute. Duplicate
supervisors are rejected, the task uses IgnoreNew, and port 3000 is exclusive.
Logs roll at 2 MB on process restarts. Sessions deliberately end on server
restart; sign in again. Preferences/downloads remain on each browser/device.

Verify that existing services are still available (these commands only read):

```powershell
Invoke-WebRequest http://127.0.0.1 -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:4533 -UseBasicParsing
```

This package does not configure AdGuard, Docker, Navidrome, DNS, router ports,
firewall port forwarding, or Tailscale Funnel.

## Keyboard layout update for existing installations

The mobile shell now releases its keyboard-height override when an input loses
focus and restores the outer document position after the closing animation.
This addresses the reported sequence: open Search, use the keyboard, dismiss it,
then find Home/player/navigation still shifted or shortened. Tapping outside a
text field or pressing Search on the keyboard dismisses it without clearing the
search. Library/results scrolling and current playback are preserved.

Extract the updated ZIP and open **Administrator PowerShell inside its new
rubix-player folder**. Apply its included production build:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Update-Web.ps1
```

Reopen Rubix on iPhone and use **Reload** when an update is offered. Sign in
again if prompted after the server restart. Browser settings/downloads and
the installed private HTTPS configuration stay in place. Do not remove the
Home Screen app or clear its data to apply this update.

Verify on iPhone: Search → type → keyboard Search/Done → Home. Repeat after
scrolling results, switching between text fields, rotating, and returning from
the background. The full height and bottom controls should return each time.
This sequence still needs confirmation on the user's device. WebKit reports
related delayed viewport measurements and keyboard restoration problems:
[265578](https://bugs.webkit.org/show_bug.cgi?id=265578) and
[254861](https://bugs.webkit.org/show_bug.cgi?id=254861).

## Configure private HTTPS on port 8443

With Tailscale connected, run the supplied script from the same source folder:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Configure-Tailscale.ps1
tailscale.exe serve status
```

The script reads the installed Tailscale version, supported CLI options, device
status, its actual DNS hostname, and the existing Serve configuration. It
requires Tailscale 1.52+ and checks that 8443 is vacant or already routes to
Rubix. It refuses to overwrite another listener or a Funnel-enabled 8443 port.
A before snapshot is saved in the protected state folder. It invokes only:

```powershell
tailscale.exe serve --bg --https=8443 http://127.0.0.1:3000
```

It never invokes Serve reset or Funnel. It compares unrelated Serve listeners
and routes after the operation. Tailscale may require an account-owner web
consent step to enable tailnet HTTPS certificates; complete its prompt and
rerun the script if needed. Existing access-control rules still apply.

The script writes the **actual** private HTTPS origin to `web-config.json`,
restarts only Rubix, and checks `/health` through valid HTTPS. The printed URL
will be `https://<your-pc>.<your-tailnet>.ts.net:8443`. A hostname is not supplied
in this package because it must come from your installed Tailscale.

Port 80 stays with AdGuard. Port 4533 stays with Navidrome. A conflicting 8443
configuration causes a clear error and requires review; no other route is reset.

## Install on iPhone

1. Connect Tailscale on Windows and iPhone.
2. In **Safari**, open the exact HTTPS URL printed by the script, including
   `:8443`. Do not use the iPhone's `127.0.0.1` address.
3. Sign in with a Navidrome listener account. Administrator credentials are
   unnecessary. The server authenticates against your actual Navidrome instance.
4. Safari Share → **Add to Home Screen** → Add.
5. Launch Rubix from the Home Screen and test this standalone installation
   separately. Safari may keep its own session; sign in again if prompted.

Home uses real newest/frequent albums and history recorded after playback on
this device. Search calls Navidrome search3 for tracks/albums/artists. Library
includes albums, artists, tracks, playlists, favorites, recently added, and
Downloaded. Track options support Play Next/Add to Queue/playlists/favorites/
downloads. Albums can be downloaded sequentially from their options button.
Queue arrows provide accessible touch reordering; Clear queue retains current
playback. Browsing and Now Playing never recreate the mobile audio element.

## Audio and iOS behavior

Speed is 0.50–1.50 in 0.05 steps. Pitch follows speed by default. Preserve Pitch
is feature-detected; unsupported browsers display a disabled control. Slowed,
Normal and Sped Up use 0.80/1.00/1.25. Speed, EQ, reverb and presets persist on
this device/account, separately from desktop settings.

Effects uses the existing real graph: media source → preamp → ten peaking
filters → damped reverb → analyser → volume gain → output. Reverb is opt-in,
independent of speed, with wet/dry, headroom and peak protection. EQ bypass sets
unity gain without a second output path. Spectrum/waveform/minimal use actual
analyser samples, capped at 30 fps and paused when hidden. Artwork colors come
from same-origin authenticated cover bytes, with cached worker extraction and
fallback to the theme accent. Processing is not bit-perfect.

If your iPhone interrupts processed audio when locked, choose Settings →
Playback → **Compatibility · media element**. This reloads the app and keeps
EQ/reverb/analysis disabled, with plain persistent media-element playback.
Speed and supported Media Session controls remain. Use device volume buttons
in this mode. Switch back to Effects to use EQ/reverb/visualization.

Safari requires an initial user gesture. Calls, alarms, other media, OS battery
policy, lock state or Web Audio suspension can interrupt playback. Rubix
retains the queue and position and asks you to tap Play. It does not loop a
silent track or claim it can bypass iOS restrictions. Background continuation,
track advance and lock-screen controls require real-device verification.
MP3 is the compatibility streaming option; FLAC and other codecs depend on the
installed Safari/iOS version and server transcoding. Seeking through a
transcoded upstream stream also depends on Navidrome's Range support; upstream
200/206/416 and relevant headers are preserved rather than fabricated.

Audio Info distinguishes source metadata from observed delivered MIME or saved
download MIME. Sample rate, depth, channels and delivered bitrate are left
unavailable unless actually supplied; requested MP3 bitrate is a maximum,
not a measured delivered bitrate.

## Downloads and storage

Use Download track in a track's options, or Download album. Storage shows
progress/cancel, usage/quota, removal and persistent-storage requests.
Downloads are explicit, bounded to 384 MB per track/available quota, and saved
atomically to IndexedDB with actual metadata/MIME and optional artwork. An
interrupted download does not appear complete. Downloads are preferred when
available and use a dedicated service-worker route with real byte ranges.
The app shell cache never automatically caches authenticated API responses,
stream URLs, tokens, passwords or arbitrary music. The service worker caches
only its compiled static asset list.

Downloads on this device can play offline without a live Navidrome session.
To verify: download a track while online, wait for success, disconnect Wi-Fi
and cellular/Tailscale, reopen Rubix, choose Open downloads and play/seek it.
Offline support requires the first online load to finish and the service
worker to control the page; reload once if prompted. If browser storage was
evicted, the missing download reports an error; it is not silently marked as
available. Re-download to update files whose library contents changed.

Offline music and imported backgrounds are device-local private copies, not
encrypted vaults or permanent storage. iOS can evict them. Signing out clears
this account's downloaded music/artwork. If offline, server-side logout is
retried when the server is available; local sign-out still completes. Keep the
Navidrome originals. Background downloads are not promised on iOS.

Custom PNG/JPEG/GIF files are validated by signature, size, dimensions and GIF
frame budget, then stored as original blobs with a still preview. Original GIF
bytes animate in the browser image decoder. Pause/reduced motion/hidden views
use the still preview. Missing/evicted backgrounds show a clear message. Effects
include blur, dimming, brightness, saturation, fit and position. Themes reuse
central CSS variables with validated custom colors/import/export/contrast.

## Start, stop, update and uninstall

In Administrator PowerShell from the source folder:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Stop-RubixWeb.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Start-RubixWeb.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Update-Web.ps1
Get-ScheduledTask -TaskName 'Rubix Player Web' | Get-ScheduledTaskInfo
Get-Content C:\ProgramData\RubixPlayerWeb\logs\server.log -Tail 30
Get-Content C:\ProgramData\RubixPlayerWeb\logs\error.log -Tail 30
Get-Content C:\ProgramData\RubixPlayerWeb\logs\supervisor.log -Tail 30
```

Stop sends a local parent/child IPC shutdown and allows active streams to drain
before termination. It does not stop Docker, Navidrome, AdGuard or Tailscale.
Updating replaces only Rubix application directories and retains web-config,
state, logs and browser data. To uninstall, stop Rubix, unregister only this
scheduled task, then remove its installation folder. Remove only the Rubix
8443 Serve route after inspecting `tailscale serve --help`; never reset all
Serve settings. No uninstall action is run by this package.

## Rebuild and run manually

From the project folder in a normal PowerShell terminal:

```powershell
npm.cmd ci
npm.cmd run web:check
npm.cmd run web:build
npm.cmd run web:start
```

The manual command runs in the foreground on 127.0.0.1:3000. For a private HTTPS
host with manual startup, first set the actual configured origin:

```powershell
$env:RUBIX_PUBLIC_ORIGIN = 'https://ACTUAL-PC.ACTUAL-TAILNET.ts.net:8443'
$env:RUBIX_NAVIDROME_URL = 'http://127.0.0.1:4533/'
npm.cmd run web:start
```

Replace the example with the hostname Tailscale reports. Do not change these
into frontend VITE credentials. No administrator password is bundled. Passwords
are held only in server memory for active sessions; salted Subsonic tokens are
generated server-side per request. Secure, HttpOnly, SameSite=Strict cookies
are used over HTTPS; loopback HTTP has its own separate local cookie. Sessions
expire after 24 hours idle/seven days absolute, and mutations require exact
Origin, JSON, client marker and session-bound CSRF. Login is rate limited.
The proxy cannot accept arbitrary destinations or filesystem paths and never
follows authenticated redirects.

Desktop remains the normal Tauri workflow (`npm.cmd run check`,
`npm.cmd run desktop:build`). This mobile package includes the original supplied
0.3.0 Windows binaries unchanged; it does not mislabel them as a new desktop
rebuild. The Rust source/configuration/desktop settings schema are unchanged.
The updated desktop frontend has been compiled and regression tested.

## Troubleshooting

- **NativeCommandError at `tailscale serve --help`:** the first mobile package
  treated informational native stderr as terminating errors in Windows PowerShell
  5.1. The corrected Configure-Tailscale.ps1 captures help in a child scope with
  Continue and converts each record to text; outer setup errors still use Stop.
  Update both the source and installed Configure-Tailscale.ps1 copies, then rerun
  only Configure-Tailscale.ps1. The existing startup task does not need reinstalling.

- **Port 3000 in use:** do not kill unrelated processes. Inspect
  `Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 3000` and the Rubix
  task status. Stop the duplicate Rubix instance or resolve that listener.
- **403 host error:** run Configure-Tailscale and use its exact hostname/8443.
  The server intentionally rejects unconfigured hosts and cross-site requests.
- **Cannot log in:** check Navidrome at 127.0.0.1:4533 on Windows and the listener
  account/password. Wrong upstream redirects are rejected. No Docker edit is
  normally required. Rate limiting resets after 15 minutes.
- **HTTPS fails:** inspect Serve status, Tailscale device connection and tailnet
  certificate consent. Never use Funnel or router forwarding as a workaround.
- **No sound:** tap Play, check device volume, try MP3 quality on the next track,
  then Compatibility playback if Web Audio is interrupted by iOS.
- **Task stopped after a reboot:** inspect task LastTaskResult and logs. A stale
  supervisor.lock with a PID reused by another process can conservatively block
  startup; only after confirming no Rubix process/listener exists, remove that
  Rubix state lock and start its task again. No unrelated process is terminated.
- **Downloads disappear:** browser eviction/storage clearing is possible. Check
  usage/quota, request persistent storage where available, and download again.
- **New build available:** an explicit Reload action activates the waiting
  service worker; it is not activated in the middle of playback automatically.

## Sources used for compatibility decisions

- https://tailscale.com/docs/features/tailscale-serve
- https://tailscale.com/docs/reference/tailscale-cli/serve
- https://opensubsonic.netlify.app/docs/endpoints/stream/
- https://www.w3.org/TR/webaudio/
- https://bugs.webkit.org/show_bug.cgi?id=261554

See MOBILE_VERIFICATION.md for executed tests and remaining device checks.

## Mobile layout update

Home album sections now use horizontally scrollable rows; Albums and Recently
Added keep the full grid. Album labels and options have separate space. Header,
player and navigation spacing is reduced while touch targets remain at least
44 pixels. All shell ancestors use the large viewport in Home Screen mode to
avoid the status-bar-sized bottom gap reported in WebKit. Safari tabs retain
dynamic viewport sizing. Notch/home-indicator insets are still applied once.

For an existing installation, extract the latest package and run this from its
new rubix-player folder in Administrator PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Update-Web.ps1
```

Do not run Install-Startup again. Update-Web preserves the private hostname
configuration and browser preferences/downloads. It restarts the web server,
so sign in again if asked. On iPhone, close and reopen Rubix, then use Reload
if the update banner appears. No removal of the PWA or clearing of downloads
is needed. The rebuilt web assets have new hashes for service-worker updates.

Compatibility reference: https://bugs.webkit.org/show_bug.cgi?id=254868
