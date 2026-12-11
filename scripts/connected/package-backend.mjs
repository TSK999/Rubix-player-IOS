import {readFile,writeFile} from 'node:fs/promises';
const read=path=>readFile(path,'utf8');
const key=(await read('src/services/rubix/config.ts')).match(/eyJhbG[^'\s]+/)[0];
await writeFile('.env.example',`# Confirmed public client settings. Never put a service-role key in Vite.
VITE_RUBIX_BACKEND_URL=https://ogkuwbdziljwbgspwoqp.supabase.co
VITE_RUBIX_ANON_KEY=${key}
VITE_RUBIX_ACCOUNTS_API_URL=https://ogkuwbdziljwbgspwoqp.supabase.co/functions/v1/rubix-accounts
# Set only after the actual callback URL is allow-listed and verified.
VITE_RUBIX_AUTH_REDIRECT_URL=
`);
await writeFile('backend-deployment/types/player.types.ts',await read('src/services/rubix/database.types.ts'));
let body=`# Lovable deployment — Rubix Player v0.5.0 Connected

**Prepared deployment package. Codex has not deployed this migration or function.**

Apply to the existing managed project \`ogkuwbdziljwbgspwoqp\` only. Do not create a new
Supabase project or a separate authentication system. Music remains self-hosted.

## Deployment sequence

1. Record the current database/function revision, export existing data and snapshot
   \`pg_policies\` for \`realtime.messages\`. Check that none of the new \`player_*\` objects exists.
   If a name already exists, reconcile its schema; do not overwrite it silently.
2. Apply the migration below as one transaction through Lovable's migration mechanism.
   It adds Player ownership constraints, indexes, RLS/grants, session-bound device revocation,
   monotonic listening events, unique scrobble claims and preference compare-and-swap RPCs.
3. Keep all existing Launcher Realtime policies unchanged. Two additive permissive policies
   authorize exact \`connect:user:\` + authenticated UUID topics for SELECT and INSERT, covering
   both broadcast and presence. Two additive restrictive guards apply only to \`connect:%\`
   so an unrelated broad permissive policy cannot grant another account's Connect channel.
   Compare the original Launcher policy expressions with the snapshot after migration.
4. Copy BOTH Accounts function files below into \`supabase/functions/rubix-accounts/\` and deploy
   this existing function. Keep \`[functions.rubix-accounts] verify_jwt = false\`: signup/signin/
   refresh are public, while me/signout validate their bearer explicitly.
5. The function uses backend environment variables \`SUPABASE_URL\`, \`SUPABASE_ANON_KEY\` and
   \`SUPABASE_SERVICE_ROLE_KEY\` already managed by Lovable. Never send the service-role key to
   Codex, the Player, Vite environment, repository or deployment ZIP.
6. Configure only verified redirects described below. Keep all Launcher redirect entries.
7. Run SQL inspection, local PostgreSQL tests and two-account production WebSocket/REST tests.
   Test anonymous denial, all Player tables, cross-owner composite FKs, and Broadcast AND
   Presence read/write. Re-run Launcher signin, signup, profiles/roles, communities,
   conversations and existing topic behavior. Review auth/API errors and actual quotas.
8. Regenerate the full production TypeScript Database definitions in the Launcher and merge
   new Player tables/RPCs. The subset below does not replace Launcher definitions.
9. Report deployed migration/function revisions and exact acceptance-test results. A successful
   SQL execution or a user UUID in a topic name is not production security verification.

## Accounts compatibility and signout lifetime

All existing signin/signup/refresh/me/profile endpoints and response fields are retained.
Bodyless POST /rubix-accounts/signout remains valid and returns ok:true only after real
server-side revocation; the default scope is explicitly local. A JSON body {"scope":"global"}
separately revokes all refresh sessions for that identity and can sign out Launcher devices.
The access token is verified with auth.getUser(token) before auth.admin.signOut(token, scope).
Both returned errors and thrown failures produce non-success responses.

Revoked refresh tokens cannot issue new tokens. Already-issued access JWTs remain valid until
exp (the handover reports a total one-hour lifetime; verify current project settings). This
package does not claim immediate invalidation of those JWTs. Realtime permissions are cached
for an existing socket: an honest Player checks revocation every 30 seconds; malicious sockets
require reauthorization/disconnection or expiry.

The Player client uses the SDK's actual-session signout while the deployed legacy Edge endpoint
is pending correction. Only the SDK owns refresh; no competing Accounts refresh loop is added.

`;
for(const[path,language]of[
 ['backend-deployment/migrations/202612110001_player_connected.sql','sql'],
 ['backend-deployment/functions/rubix-accounts/index.ts','typescript'],
 ['backend-deployment/functions/rubix-accounts/signout.ts','typescript'],
 ['backend-deployment/verification/schema.sql','sql'],
 ['backend-deployment/types/player.types.ts','typescript'],
])body+=`## ${path}\n\n\`\`\`${language}\n${(await read(path)).trimEnd()}\n\`\`\`\n\n`;
body+=`## Redirect configuration\n\n${await read('backend-deployment/OAUTH_REDIRECTS.md')}\n\n## Acceptance procedure\n\n${await read('backend-deployment/verification/INTEGRATION.md')}\n\n## Executable cross-account Realtime tests\n\n\`\`\`javascript\n${await read('backend-deployment/verification/realtime-security.mjs')}\n\`\`\`\n\n## Rollback\n\n${await read('backend-deployment/rollback/README.md')}\n\n\`\`\`sql\n${await read('backend-deployment/rollback/remove-player.sql')}\n\`\`\`\n`;
await writeFile('LOVABLE_DEPLOYMENT.md',body);
console.log('Prepared LOVABLE_DEPLOYMENT.md with the exact SQL, function files, verification and rollback code. Nothing has been deployed.');
