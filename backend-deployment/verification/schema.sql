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
