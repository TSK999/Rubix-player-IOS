# Rollback

1. Stop/disable Player cloud features on affected clients. Local playback stays independent.
2. Export all `player_*` tables before destructive rollback; keep the export private.
3. Restore the previous Accounts function from Lovable's source revision if a regression is
   confirmed. Prefer keeping the signout fix: reverting restores a known session-revocation bug.
4. Run `remove-player.sql` only after the export is verified and loss of Player cloud history
   is explicitly accepted. It is intentionally not an automatic migration.
5. Keep existing Launcher Realtime policies and Auth redirect entries. Removing Player-specific
   redirect entries is optional once no deployed Player clients use them.
6. Reinstall the previous app build over the existing installation. Do not delete settings,
   music libraries, Keychain entries, Credential Manager entries or offline downloads.
