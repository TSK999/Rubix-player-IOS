# Rubix Player v0.5.0 backend deployment

**Prepared only. Nothing here has been deployed to Lovable Cloud.**

Use the root `LOVABLE_DEPLOYMENT.md` as the complete deployment runbook. Apply the migration
once in a transaction to project `ogkuwbdziljwbgspwoqp`, deploy both Accounts function files,
and run SQL and two-account WebSocket verification before accepting the release.

Only additive `player_*` objects and four new Realtime policies are installed. Existing
Launcher policies, profiles, roles, triggers, favorites and playlists are preserved.
No client carries a service-role key. Music and credentials remain on the music server/device.
