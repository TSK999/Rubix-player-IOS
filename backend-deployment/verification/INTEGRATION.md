# Deployment acceptance tests

Run `schema.sql`, then `npm run backend:test` for the local PostgreSQL regression suite.
The latter uses local JWT/topic stubs and **does not** prove production WebSocket authorization.

Use two independent disposable Rubix accounts with verified emails. Do not paste credentials
into issue comments, screenshots or saved reports. Obtain tokens locally and run:

```sh
export RUBIX_BACKEND_URL=https://ogkuwbdziljwbgspwoqp.supabase.co
# Set RUBIX_ANON_KEY, RUBIX_TEST_ACCOUNT_A_ACCESS_TOKEN and RUBIX_TEST_ACCOUNT_B_ACCESS_TOKEN privately.
node backend-deployment/verification/realtime-security.mjs
```

For each account, repeat REST SELECT/INSERT/UPDATE tests against every Player table. An account
must read only its rows. Attempts to use another account's `server_id` or `device_id` with the
caller's `user_id` must fail composite foreign keys. Changing `user_id` must fail RLS.

1. Sign in account A on two devices and account B on a third. Discover only A's devices under A.
2. Test Broadcast and Presence both directions with `private: true`. Test malformed topics and
   `connect:user:<other-user>:suffix`; no arbitrary UUID cast errors or access may occur.
3. Retry one event ID with lower/higher listening totals; total must stay monotonic. Retry a
   session/device with a different event ID; it must fail the unique constraint.
4. Play a legitimate repeat; its new playback session must count separately. Handoff keeps the
   session ID, counts one play, and adds only non-overlapping source/destination listening.
5. Put a controller offline. It must not count playback that another device produces. Listen on
   the actual player offline; restart; reconnect; verify one synchronized event per segment.
6. Revoke a device. Player database access and new private subscriptions must fail for that
   session, including attempts to register a fresh device UUID. Existing sockets have cached
   authorization: an honest Player disconnects on the 30-second heartbeat; force disconnect/
   refresh or let the old JWT expire before asserting malicious-client socket revocation.
7. Sign out a disposable session with bodyless POST `/rubix-accounts/signout`: verify `ok:true`,
   `scope:local`, that its refresh token fails, and that another device's refresh still works.
8. Create fresh disposable sessions; POST `{ "scope": "global" }`; verify all refresh tokens
   fail. Invalid bearer, invalid scope, malformed JSON and a simulated upstream outage must
   return non-success responses. Already-issued JWTs can work until their `exp` time.
9. Sign in the same accounts in Launcher. Verify existing profiles/roles, community/conversation
   presence and broadcasts, privacy rules, signup provisioning and account recovery.
10. Verify quotas/connection/message limits in the actual Lovable dashboard. Report measured
    counts; supplied handover health figures are historical, not verified current quotas.

Physical devices: Windows + the user's iPhone, lock-screen/Bluetooth controls, incoming calls,
background/suspension, sleep/wake, audio output changes, Tailscale loss and Wi-Fi/cellular handover.
Log first audio time/bytes, buffered seconds, peak memory, CPU and battery with real music files.
Do not mark these complete based on a browser simulation or a successful compiler run.
