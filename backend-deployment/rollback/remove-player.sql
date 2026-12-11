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
