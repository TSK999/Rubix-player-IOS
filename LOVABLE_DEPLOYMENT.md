# Lovable deployment — Rubix Player v0.5.0 Connected

**Prepared deployment package. Codex has not deployed this migration or function.**

Apply to the existing managed project `ogkuwbdziljwbgspwoqp` only. Do not create a new
Supabase project or a separate authentication system. Music remains self-hosted.

## Deployment sequence

1. Record the current database/function revision, export existing data and snapshot
   `pg_policies` for `realtime.messages`. Check that none of the new `player_*` objects exists.
   If a name already exists, reconcile its schema; do not overwrite it silently.
2. Apply the migration below as one transaction through Lovable's migration mechanism.
   It adds Player ownership constraints, indexes, RLS/grants, session-bound device revocation,
   monotonic listening events, unique scrobble claims and preference compare-and-swap RPCs.
3. Keep all existing Launcher Realtime policies unchanged. Two additive permissive policies
   authorize exact `connect:user:` + authenticated UUID topics for SELECT and INSERT, covering
   both broadcast and presence. Two additive restrictive guards apply only to `connect:%`
   so an unrelated broad permissive policy cannot grant another account's Connect channel.
   Compare the original Launcher policy expressions with the snapshot after migration.
4. Copy BOTH Accounts function files below into `supabase/functions/rubix-accounts/` and deploy
   this existing function. Keep `[functions.rubix-accounts] verify_jwt = false`: signup/signin/
   refresh are public, while me/signout validate their bearer explicitly.
5. The function uses backend environment variables `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY` already managed by Lovable. Never send the service-role key to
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

## backend-deployment/migrations/202612110001_player_connected.sql

```sql
-- Rubix Player v0.5.0. ADDITIVE, manually applied by Lovable. No Launcher objects replaced.
begin;
create table public.player_device_revocations (
  user_id uuid not null references auth.users(id) on delete cascade,
  auth_session_id uuid not null,
  revoked_at timestamptz not null default now(),
  primary key(user_id,auth_session_id)
);
alter table public.player_device_revocations enable row level security;
create policy player_revocations_read on public.player_device_revocations for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.player_device_revocations from anon, authenticated;
grant select on public.player_device_revocations to authenticated;

create function public.player_session_allowed() returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and auth.jwt()->>'session_id' is not null and not exists (
    select 1 from public.player_device_revocations r
    where r.user_id = auth.uid() and r.auth_session_id::text = auth.jwt()->>'session_id'
  );
$$;
revoke all on function public.player_session_allowed() from public, anon;
grant execute on function public.player_session_allowed() to authenticated;

create table public.player_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  platform text not null check (platform in ('windows','ios','web')),
  client_version text not null check (char_length(client_version) between 1 and 32),
  capabilities jsonb not null default '[]'::jsonb check (jsonb_typeof(capabilities) = 'array' and octet_length(capabilities::text) <= 2048),
  auth_session_id uuid not null default (auth.jwt()->>'session_id')::uuid,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key(user_id,device_id)
);
create function public.player_bind_device() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id or new.device_id <> old.device_id then raise exception 'Device ownership is immutable'; end if;
    -- Only the definer revocation RPC can update this column (column grants below).
    if new.revoked_at is distinct from old.revoked_at and new.revoked_at is not null then return new; end if;
    if old.auth_session_id::text <> auth.jwt()->>'session_id' then new.revoked_at := null; end if;
  end if;
  new.auth_session_id := (auth.jwt()->>'session_id')::uuid;
  new.last_seen_at := now();
  return new;
end;
$$;
create trigger player_bind_device before insert or update on public.player_devices for each row execute function public.player_bind_device();

create table public.player_server_instances (
  user_id uuid not null references auth.users(id) on delete cascade,
  server_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key(user_id,server_id)
  -- Deliberately no URL, private address, password, salt, token or stream URL.
);
create table public.player_listen_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  playback_session_id uuid not null,
  server_id uuid not null,
  device_id uuid not null,
  track_id text not null check (char_length(track_id) between 1 and 1024 and track_id !~* '(https?://|[?&](t|s|p|token|password)=)'),
  title text not null check (char_length(title) <= 1024),
  artist text not null default '' check (char_length(artist) <= 1024),
  album text not null default '' check (char_length(album) <= 1024),
  started_at timestamptz not null,
  listened_seconds numeric not null check (listened_seconds >= 0 and listened_seconds <= 604800),
  duration_seconds numeric not null check (duration_seconds >= 0 and duration_seconds <= 604800),
  completed boolean not null default false,
  scrobble_status text not null default 'pending' check (scrobble_status in ('pending','submitted','uncertain','ineligible')),
  updated_at timestamptz not null default now(),
  primary key(user_id,event_id),
  unique(user_id,playback_session_id,device_id),
  foreign key(user_id,server_id) references public.player_server_instances(user_id,server_id) on delete cascade,
  foreign key(user_id,device_id) references public.player_devices(user_id,device_id) on delete cascade
);
create index player_events_time on public.player_listen_events(user_id,started_at desc,event_id);
create index player_events_track on public.player_listen_events(user_id,server_id,track_id);
create function public.player_event_monotonic() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.user_id <> old.user_id or new.event_id <> old.event_id or new.playback_session_id <> old.playback_session_id
    or new.device_id <> old.device_id or new.server_id <> old.server_id or new.track_id <> old.track_id
    or new.started_at <> old.started_at then raise exception 'Listen event identity is immutable'; end if;
  new.listened_seconds := greatest(old.listened_seconds,new.listened_seconds);
  new.completed := old.completed or new.completed;
  if old.scrobble_status = 'submitted' or (old.scrobble_status = 'uncertain' and new.scrobble_status not in ('submitted','uncertain')) then new.scrobble_status := old.scrobble_status; end if;
  new.updated_at := now(); return new;
end;
$$;
create trigger player_event_monotonic before update on public.player_listen_events for each row execute function public.player_event_monotonic();

create table public.player_playback_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  server_id uuid not null,
  playback_session_id uuid not null,
  revision bigint not null check (revision >= 0),
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 262144),
  updated_at timestamptz not null default now(),
  primary key(user_id,device_id),
  foreign key(user_id,server_id) references public.player_server_instances(user_id,server_id) on delete cascade,
  foreign key(user_id,device_id) references public.player_devices(user_id,device_id) on delete cascade
);
create table public.player_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  preferences jsonb not null check (jsonb_typeof(preferences) = 'object' and octet_length(preferences::text) <= 32768),
  updated_at timestamptz not null default now()
);
create table public.player_scrobble_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  playback_session_id uuid not null,
  server_id uuid not null,
  track_id text not null check (char_length(track_id) between 1 and 1024),
  device_id uuid not null,
  created_at timestamptz not null default now(),
  primary key(user_id,playback_session_id),
  foreign key(user_id,server_id) references public.player_server_instances(user_id,server_id) on delete cascade,
  foreign key(user_id,device_id) references public.player_devices(user_id,device_id) on delete cascade
);

-- All Player data reads/writes require the owner and a non-revoked Player session.
do $$ declare t text; begin
  foreach t in array array['player_devices','player_server_instances','player_listen_events','player_playback_state','player_preferences','player_scrobble_claims'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id and (select public.player_session_allowed()))',t||'_read',t);
  end loop;
  foreach t in array array['player_devices','player_server_instances','player_listen_events','player_playback_state'] loop
    execute format('grant insert on public.%I to authenticated',t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id and (select public.player_session_allowed()))',t||'_insert',t);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id and (select public.player_session_allowed())) with check ((select auth.uid()) = user_id and (select public.player_session_allowed()))',t||'_update',t);
  end loop;
end $$;
grant update(name,platform,client_version,capabilities,last_seen_at) on public.player_devices to authenticated;
grant update(name) on public.player_server_instances to authenticated;
grant update on public.player_listen_events,public.player_playback_state to authenticated;
-- Device registrations cannot be deleted to bypass a revocation. Preferences use CAS RPC only.

create function public.player_revoke_device(target_device_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare target_session uuid; begin
  if not public.player_session_allowed() then raise exception 'Player session revoked'; end if;
  select auth_session_id into target_session from public.player_devices where user_id=auth.uid() and device_id=target_device_id for update;
  if target_session is null then raise exception 'Device not found'; end if;
  insert into public.player_device_revocations(user_id,auth_session_id) values(auth.uid(),target_session) on conflict do nothing;
  update public.player_devices set revoked_at=now() where user_id=auth.uid() and device_id=target_device_id;
end;
$$;
create function public.player_claim_scrobble(session_id uuid, server uuid, track text, device uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare affected integer; begin
  if not public.player_session_allowed() then raise exception 'Player session revoked'; end if;
  if not exists(select 1 from public.player_devices where user_id=auth.uid() and device_id=device and auth_session_id::text=auth.jwt()->>'session_id' and revoked_at is null) then raise exception 'Device not authorized'; end if;
  insert into public.player_scrobble_claims(user_id,playback_session_id,server_id,track_id,device_id)
    values(auth.uid(),session_id,server,track,device) on conflict do nothing;
  get diagnostics affected = row_count; return affected = 1;
end;
$$;
create function public.player_save_preferences(expected_revision bigint, value jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare result bigint; begin
  if not public.player_session_allowed() then raise exception 'Player session revoked'; end if;
  if expected_revision = 0 then
    insert into public.player_preferences(user_id,preferences) values(auth.uid(),value) on conflict do nothing returning revision into result;
  else
    update public.player_preferences set preferences=value,revision=revision+1,updated_at=now()
      where user_id=auth.uid() and revision=expected_revision returning revision into result;
  end if;
  if result is null then raise exception 'Preferences revision conflict' using errcode='40001'; end if;
  return result;
end;
$$;
revoke all on function public.player_revoke_device(uuid),public.player_claim_scrobble(uuid,uuid,text,uuid),public.player_save_preferences(bigint,jsonb) from public,anon;
grant execute on function public.player_revoke_device(uuid),public.player_claim_scrobble(uuid,uuid,text,uuid),public.player_save_preferences(bigint,jsonb) to authenticated;

-- Add new policies. Do not ALTER/DROP the Launcher's existing topic policies.
create policy player_connect_receive on realtime.messages for select to authenticated using (
  realtime.topic() = ('connect:user:' || (select auth.uid())::text)
  and extension in ('broadcast','presence') and (select public.player_session_allowed())
);
create policy player_connect_send on realtime.messages for insert to authenticated with check (
  realtime.topic() = ('connect:user:' || (select auth.uid())::text)
  and extension in ('broadcast','presence') and (select public.player_session_allowed())
);
-- Existing permissive Launcher policies are OR-ed. A restrictive guard ensures any other
-- broad policy cannot accidentally grant cross-account Connect topics. Non-Connect topics
-- pass through unchanged, so existing Launcher authorizations continue to decide access.
create policy player_connect_guard_read on realtime.messages as restrictive for select to authenticated using (
  case when realtime.topic() like 'connect:%' then
    realtime.topic() = ('connect:user:' || (select auth.uid())::text)
    and extension in ('broadcast','presence') and (select public.player_session_allowed())
  else true end
);
create policy player_connect_guard_write on realtime.messages as restrictive for insert to authenticated with check (
  case when realtime.topic() like 'connect:%' then
    realtime.topic() = ('connect:user:' || (select auth.uid())::text)
    and extension in ('broadcast','presence') and (select public.player_session_allowed())
  else true end
);
commit;
```

## backend-deployment/functions/rubix-accounts/index.ts

```typescript
// RUBIX Accounts API
// Public endpoints for third-party apps to sign up / sign in / verify tokens
// against the RUBIX user database.
//
// Endpoints (POST JSON unless noted):
//   POST /rubix-accounts/signup        { email, password, username, display_name? }
//   POST /rubix-accounts/signin        { email, password }
//   POST /rubix-accounts/refresh       { refresh_token }
//   POST /rubix-accounts/signout       Authorization: Bearer <access_token>
//   GET  /rubix-accounts/me            Authorization: Bearer <access_token>
//   GET  /rubix-accounts/profile?username=foo
//
// All responses are JSON. CORS is open (*).

import { handleSignout } from "./signout.ts";

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "private, no-store" },
  });

const anon = () => createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = () =>
  createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const PROFILE_COLS =
  "id, user_id, username, display_name, avatar_url, bio, background_url, background_kind, privacy, pronouns, location, status_emoji, status_text";

const fetchProfileByUserId = async (userId: string) => {
  const { data, error } = await admin()
    .from("profiles")
    .select(PROFILE_COLS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Profile lookup failed.");
  return data;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  // path after the function name
  const path = url.pathname.replace(/^.*\/rubix-accounts/, "") || "/";

  try {
    // ---------- SIGNUP ----------
    if (path === "/signup" && req.method === "POST") {
      const { email, password, username, display_name } = await req.json();
      if (!email || !password || !username) {
        return json({ error: "email, password, username are required" }, 400);
      }
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
        return json(
          { error: "username must be 3-20 chars, letters/numbers/underscore" },
          400,
        );
      }

      const { data, error } = await anon().auth.signUp({
        email,
        password,
        options: {
          data: { username, display_name: display_name ?? username },
        },
      });
      if (error) return json({ error: error.message }, 400);

      return json({
        user: data.user,
        session: data.session,
        message: data.session
          ? "Account created and signed in."
          : "Account created. Verify your email to sign in.",
      });
    }

    // ---------- SIGNIN ----------
    if (path === "/signin" && req.method === "POST") {
      const { email, password } = await req.json();
      if (!email || !password) {
        return json({ error: "email and password are required" }, 400);
      }
      const { data, error } = await anon().auth.signInWithPassword({
        email,
        password,
      });
      if (error) return json({ error: error.message }, 401);
      const profile = data.user
        ? await fetchProfileByUserId(data.user.id)
        : null;
      return json({ session: data.session, user: data.user, profile });
    }

    // ---------- REFRESH ----------
    if (path === "/refresh" && req.method === "POST") {
      const { refresh_token } = await req.json();
      if (!refresh_token) return json({ error: "refresh_token required" }, 400);
      const { data, error } = await anon().auth.refreshSession({
        refresh_token,
      });
      if (error) return json({ error: error.message }, 401);
      return json({ session: data.session, user: data.user });
    }

    // ---------- SIGNOUT ----------
    if (path === "/signout" && req.method === "POST") {
      const backend = admin();
      return handleSignout(req, {
        headers: corsHeaders,
        verify: async (token) => {
          const { data, error } = await backend.auth.getUser(token);
          return { user: data.user, error };
        },
        revoke: (token, scope) => backend.auth.admin.signOut(token, scope),
      });
    }

    // ---------- ME (verify token + get profile) ----------
    if (path === "/me" && req.method === "GET") {
      const auth = req.headers.get("Authorization") ?? "";
      const token = auth.replace(/^Bearer\s+/i, "");
      if (!token) return json({ error: "missing bearer token" }, 401);
      const { data, error } = await admin().auth.getUser(token);
      if (error || !data.user) return json({ error: "invalid token" }, 401);
      const profile = await fetchProfileByUserId(data.user.id);
      return json({ user: data.user, profile });
    }

    // ---------- PUBLIC PROFILE LOOKUP ----------
    // Only returns profiles whose privacy = 'public'. Friends-only / private
    // profiles must be fetched via an authenticated client that respects RLS.
    if (path === "/profile" && req.method === "GET") {
      const username = url.searchParams.get("username");
      if (!username || !/^[a-zA-Z0-9_]{3,20}$/.test(username)) return json({ error: "valid username required" }, 400);
      const { data, error } = await admin()
        .from("profiles")
        .select(PROFILE_COLS)
        .ilike("username", username)
        .eq("privacy", "public")
        .maybeSingle();
      if (error) return json({ error: error.message }, 400);
      if (!data) return json({ error: "not found" }, 404);
      return json({ profile: data });
    }

    return json(
      {
        error: "not found",
        endpoints: [
          "POST /signup",
          "POST /signin",
          "POST /refresh",
          "POST /signout",
          "GET  /me",
          "GET  /profile?username=",
        ],
      },
      404,
    );
  } catch (e) {
    return json({ error: "Account request failed." }, 500);
  }
});
```

## backend-deployment/functions/rubix-accounts/signout.ts

```typescript
// Pure handler separated for automated tests. No session/token logging.
export interface SignoutDependencies {
  verify: (token: string) => Promise<{ user: { id: string } | null; error: unknown }>;
  revoke: (token: string, scope: 'local' | 'global') => Promise<{ error: unknown }>;
  headers: Record<string, string>;
}
export async function handleSignout(request: Request, dependencies: SignoutDependencies): Promise<Response> {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...dependencies.headers, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
  const match = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '');
  if (!match) return json({ error: 'missing bearer token' }, 401);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 1024) return json({ error: 'request too large' }, 413);
    if (text.trim()) {
      const value = JSON.parse(text);
      if (!value || Array.isArray(value) || typeof value !== 'object') return json({ error: 'invalid JSON body' }, 400);
      body = value;
    }
  } catch { return json({ error: 'invalid JSON body' }, 400); }
  // Legacy Launcher requests have no body. Ordinary signout always revokes this session only.
  const scope = body.scope ?? 'local';
  if (scope !== 'local' && scope !== 'global') return json({ error: 'scope must be local or global' }, 400);
  try {
    const checked = await dependencies.verify(match[1]);
    if (checked.error || !checked.user) return json({ error: 'invalid token' }, 401);
    const { error } = await dependencies.revoke(match[1], scope);
    if (error) return json({ error: 'session revocation failed' }, 502);
    return json({ ok: true, scope });
  } catch { return json({ error: 'account service unavailable' }, 503); }
}
```

## backend-deployment/verification/schema.sql

```sql
-- Run as the Lovable database administrator. Inspect all results before deployment acceptance.
select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname like 'player_%' and c.relkind='r' order by c.relname;
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies where (schemaname='public' and tablename like 'player_%')
   or (schemaname='realtime' and tablename='messages') order by schemaname,tablename,policyname;
select conrelid::regclass,conname,pg_get_constraintdef(oid) from pg_constraint
where conrelid in (select oid from pg_class where relname like 'player_%') order by conrelid,conname;
select table_name,grantee,privilege_type from information_schema.role_table_grants
where table_schema='public' and table_name like 'player_%' and grantee in ('anon','authenticated');
-- Must be zero: no cross-owner device/server references.
select count(*) as invalid_events from public.player_listen_events e
left join public.player_devices d on d.user_id=e.user_id and d.device_id=e.device_id
left join public.player_server_instances s on s.user_id=e.user_id and s.server_id=e.server_id
where d.device_id is null or s.server_id is null;
select user_id,playback_session_id,device_id,count(*) from public.player_listen_events
 group by user_id,playback_session_id,device_id having count(*) > 1;
-- Compare existing Launcher policies with the predeployment snapshot; all must still exist verbatim.
```

## backend-deployment/types/player.types.ts

```typescript
// Additive Player schema. Regenerate against production after Lovable applies the package.
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
export type DeviceRow = {
  user_id: string;
  device_id: string;
  name: string;
  platform: 'windows' | 'ios' | 'web';
  client_version: string;
  capabilities: Json;
  auth_session_id: string;
  last_seen_at: string;
  created_at: string;
  revoked_at: string | null;
};
export type ServerRow = { user_id: string; server_id: string; name: string; created_at: string };
export type ListenRow = {
  user_id: string;
  event_id: string;
  playback_session_id: string;
  server_id: string;
  track_id: string;
  device_id: string;
  title: string;
  artist: string;
  album: string;
  started_at: string;
  listened_seconds: number;
  duration_seconds: number;
  completed: boolean;
  scrobble_status: 'pending' | 'submitted' | 'uncertain' | 'ineligible';
  updated_at: string;
};
export type PlaybackRow = {
  user_id: string;
  device_id: string;
  server_id: string;
  playback_session_id: string;
  revision: number;
  state: Json;
  updated_at: string;
};
export type PreferencesRow = {
  user_id: string;
  revision: number;
  preferences: Json;
  updated_at: string;
};
type Table<R, I = R, U = Partial<I>> = { Row: R; Insert: I; Update: U; Relationships: [] };
export type Database = {
  public: {
    Tables: {
      profiles: Table<{
        user_id: string;
        username: string;
        display_name: string | null;
        avatar_url: string | null;
      }>;
      player_devices: Table<
        DeviceRow,
        Omit<DeviceRow, 'auth_session_id' | 'created_at' | 'revoked_at'> & { revoked_at?: null }
      >;
      player_server_instances: Table<ServerRow, Omit<ServerRow, 'created_at'>>;
      player_listen_events: Table<ListenRow>;
      player_playback_state: Table<PlaybackRow>;
      player_preferences: Table<PreferencesRow>;
      player_scrobble_claims: Table<{
        user_id: string;
        playback_session_id: string;
        server_id: string;
        track_id: string;
        device_id: string;
        created_at: string;
      }>;
    };
    Views: { [_ in never]: never };
    Functions: {
      player_revoke_device: { Args: { target_device_id: string }; Returns: undefined };
      player_claim_scrobble: {
        Args: { session_id: string; server: string; track: string; device: string };
        Returns: boolean;
      };
      player_save_preferences: {
        Args: { expected_revision: number; value: Json };
        Returns: number;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
```

## Redirect configuration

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


## Acceptance procedure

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


## Executable cross-account Realtime tests

```javascript
// Run after deployment with two independent, disposable test-account access tokens.
// Tokens are read from the environment, never printed, written or embedded in this package.
import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
const url=process.env.RUBIX_BACKEND_URL||'https://ogkuwbdziljwbgspwoqp.supabase.co';
const key=process.env.RUBIX_ANON_KEY;
const tokens=[process.env.RUBIX_TEST_ACCOUNT_A_ACCESS_TOKEN,process.env.RUBIX_TEST_ACCOUNT_B_ACCESS_TOKEN];
assert.ok(key&&tokens.every(Boolean),'Set RUBIX_ANON_KEY and two test-account access tokens.');
const clients=tokens.map(()=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}));
const users=[];
for(let i=0;i<2;i++){
  const {data,error}=await clients[i].auth.getUser(tokens[i]);assert.ifError(error);assert.ok(data.user);users.push(data.user.id);await clients[i].realtime.setAuth(tokens[i]);
}
assert.notEqual(users[0],users[1],'Use independent accounts.');
async function join(index,user,privateChannel=true){
  const channel=clients[index].channel(`connect:user:${user}`,{config:{private:privateChannel,broadcast:{ack:true,self:false},presence:{key:crypto.randomUUID()}}});
  const status=await new Promise(resolve=>{const timer=setTimeout(()=>resolve('TIMEOUT'),10000);channel.subscribe(status=>{if(['SUBSCRIBED','CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){clearTimeout(timer);resolve(status);}});});
  return{channel,status};
}
try{
  // Two clients under account A verify both receiving Broadcast and reading Presence.
  const own=await join(0,users[0]);assert.equal(own.status,'SUBSCRIBED','Own private channel must join.');
  const same=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});clients.push(same);await same.realtime.setAuth(tokens[0]);
  const peer=same.channel(`connect:user:${users[0]}`,{config:{private:true,broadcast:{ack:true,self:false},presence:{key:'verification-peer'}}});
  const broadcast=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Broadcast receive failed')),10000);peer.on('broadcast',{event:'verification'},({payload})=>{if(payload.nonce==='player-policy-test'){clearTimeout(timeout);resolve();}});});
  const presence=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Presence read failed')),10000);peer.on('presence',{event:'sync'},()=>{if(Object.values(peer.presenceState()).flat().some(v=>v.verification==='presence')){clearTimeout(timeout);resolve();}});});
  const observations=Promise.all([broadcast,presence]);observations.catch(()=>{});
  await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Same-account peer join timed out')),10000);peer.subscribe(status=>{if(status==='SUBSCRIBED'){clearTimeout(timeout);resolve();}else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'){clearTimeout(timeout);reject(Error('Same-account peer could not join'));}});});
  assert.equal(await own.channel.track({verification:'presence'}),'ok','Presence write must succeed.');
  assert.equal(await own.channel.send({type:'broadcast',event:'verification',payload:{nonce:'player-policy-test'}}),'ok','Broadcast write must succeed.');
  await observations;await same.removeAllChannels();
  const other=await join(1,users[1]);assert.equal(other.status,'SUBSCRIBED');
  const crossA=await join(0,users[1]),crossB=await join(1,users[0]);
  assert.notEqual(crossA.status,'SUBSCRIBED','A must not join B topic');assert.notEqual(crossB.status,'SUBSCRIBED','B must not join A topic');
  assert.notEqual(await crossA.channel.track({verification:'forbidden'}),'ok','Cross-account Presence publish must fail');
  assert.notEqual(await crossB.channel.send({type:'broadcast',event:'verification',payload:{forbidden:true}}),'ok','Cross-account Broadcast must fail');
  console.log('PASS: own Broadcast/Presence read/write and two-account topic isolation. Verify public channel settings and Launcher regression separately.');
}finally{await Promise.all(clients.map(client=>client.removeAllChannels()));}

```

## Rollback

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


```sql
-- DESTRUCTIVE, manual rollback after a verified export. Never run as deployment verification.
begin;
drop policy if exists player_connect_guard_read on realtime.messages;
drop policy if exists player_connect_guard_write on realtime.messages;
drop policy if exists player_connect_receive on realtime.messages;
drop policy if exists player_connect_send on realtime.messages;
drop function if exists public.player_revoke_device(uuid);
drop function if exists public.player_claim_scrobble(uuid,uuid,text,uuid);
drop function if exists public.player_save_preferences(bigint,jsonb);
drop table if exists public.player_scrobble_claims,public.player_preferences,public.player_playback_state,public.player_listen_events;
drop table if exists public.player_server_instances,public.player_devices;
drop function if exists public.player_bind_device();
drop function if exists public.player_event_monotonic();
drop function if exists public.player_session_allowed();
drop table if exists public.player_device_revocations;
commit;

```
