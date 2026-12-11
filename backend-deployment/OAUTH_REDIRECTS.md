# Authentication redirects

Keep all existing Launcher URLs and providers. The handover allow-list includes:

- `https://rubixlauncher.lovable.app/**`
- `https://preview--rubixlauncher.lovable.app/**`
- The existing project-specific Lovable preview pattern.

For Player web recovery, add **the exact actual HTTPS private origin** plus `/auth/callback`,
for example `https://<actual-machine>.<actual-tailnet>.ts.net:8443/auth/callback`. Replace the
placeholder with the verified origin from the user's Windows/Tailscale configuration; do not
invent a hostname or wildcard. Set the build's `VITE_RUBIX_AUTH_REDIRECT_URL` to that exact URL.
The web callback uses the SDK PKCE code exchange and removes the code from URL history.
The recovery email's PASSWORD_RECOVERY session exposes the new-password form.

Optionally allow `http://127.0.0.1:1420/auth/callback` for local development only. Do not remove
email confirmation requirements, existing profile/role provisioning triggers or Launcher redirects.

**Native OAuth is not enabled in v0.5.0.** Before enabling it, register and handle
`rubixplayer://auth/callback` in the Tauri and iOS targets, verify PKCE state on physical devices,
allow-list that exact URI, and test successful/cancelled/stale redirects. Do not enable a login
button on the strength of allow-list configuration alone. Native email/password login already
uses the existing account infrastructure and the platform credential stores.

CSP permits only the confirmed backend's HTTPS/WSS endpoints for account calls. If the backend
origin changes, update CSP in Tauri, the iOS Vite configuration and the Node server together.
