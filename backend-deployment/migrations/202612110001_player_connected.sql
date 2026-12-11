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
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 131072),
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
