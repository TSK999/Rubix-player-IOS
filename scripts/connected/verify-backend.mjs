import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const db=new PGlite();let checks=0;
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',sa='31111111-1111-4111-8111-111111111111',sb='32222222-2222-4222-8222-222222222222',da='41111111-1111-4111-8111-111111111111',dbb='42222222-2222-4222-8222-222222222222',serverA='51111111-1111-4111-8111-111111111111',serverB='52222222-2222-4222-8222-222222222222',session='61111111-1111-4111-8111-111111111111',event='71111111-1111-4111-8111-111111111111';
await db.exec(`create role anon;create role authenticated;create schema auth;create schema realtime;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
`);
await db.exec(`create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create table realtime.messages(id bigserial primary key,extension text,topic text);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$select current_setting('realtime.topic',true)$$;
grant usage on schema public,auth,realtime to authenticated,anon;
grant select,insert on realtime.messages to authenticated;grant usage on sequence realtime.messages_id_seq to authenticated;
create policy launcher_read on realtime.messages for select to authenticated using (realtime.topic()='user:'||auth.uid()::text);
create policy launcher_write on realtime.messages for insert to authenticated with check (realtime.topic()='user:'||auth.uid()::text);
insert into auth.users values('${a}'),('${b}');`);
const policies=(await db.query("select policyname,qual,with_check from pg_policies where policyname like 'launcher_%' order by policyname")).rows;
await db.exec(await readFile('backend-deployment/migrations/202612110001_player_connected.sql','utf8'));
async function user(id,sid){await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,session_id:sid,role:'authenticated'})]);await db.exec('set role authenticated');}
async function scalar(sql,params=[]){return Object.values((await db.query(sql,params)).rows[0])[0];}
async function denied(sql,params=[]){let rejected=false;try{await db.query(sql,params);}catch{rejected=true;}assert.ok(rejected,`Expected denial: ${sql}`);checks++;}
async function register(id,device,server){await db.query("insert into public.player_devices(user_id,device_id,name,platform,client_version)values($1,$2,'test','web','0.5.0')",[id,device]);await db.query("insert into public.player_server_instances(user_id,server_id,name)values($1,$2,'Music')",[id,server]);}
await user(a,sa);await register(a,da,serverA);await user(b,sb);await register(b,dbb,serverB);
await user(a,sa);
assert.equal(await scalar('select count(*) from public.player_devices'),1);checks++;
assert.equal(await scalar('select count(*) from public.player_server_instances where user_id=$1',[b]),0);checks++;
await denied("insert into public.player_server_instances(user_id,server_id,name)values($1,$2,'stolen')",[b,crypto.randomUUID()]);
const eventValues=[a,event,session,serverA,da,'same-track'];
const eventSQL="insert into public.player_listen_events(user_id,event_id,playback_session_id,server_id,device_id,track_id,title,started_at,listened_seconds,duration_seconds)values($1,$2,$3,$4,$5,$6,'Track',now(),10,100)";
await db.query(eventSQL,eventValues);
await denied(eventSQL,[a,crypto.randomUUID(),crypto.randomUUID(),serverB,da,'same-track']);
await denied(eventSQL,[a,crypto.randomUUID(),crypto.randomUUID(),serverA,dbb,'same-track']);
await denied(eventSQL,[a,crypto.randomUUID(),session,serverA,da,'same-track']);
await db.query('update public.player_listen_events set listened_seconds=3 where event_id=$1',[event]);assert.equal(Number(await scalar('select listened_seconds from public.player_listen_events where event_id=$1',[event])),10);checks++;
await denied('update public.player_listen_events set track_id=$1 where event_id=$2',['replacement',event]);
assert.equal(await scalar('select public.player_claim_scrobble($1,$2,$3,$4)',[session,serverA,'same-track',da]),true);checks++;
assert.equal(await scalar('select public.player_claim_scrobble($1,$2,$3,$4)',[session,serverA,'same-track',da]),false);checks++;
assert.equal(await scalar("select public.player_save_preferences(0,'{}'::jsonb)"),1);checks++;
await denied("select public.player_save_preferences(0,'{}'::jsonb)");
assert.equal(await scalar("select public.player_save_preferences(1,'{}'::jsonb)"),2);checks++;
await denied("select public.player_save_preferences(1,'{}'::jsonb)");
for(const extension of ['broadcast','presence']){
  await db.query("select set_config('realtime.topic',$1,false)",[`connect:user:${a}`]);
  await db.query('insert into realtime.messages(extension,topic)values($1,$2)',[extension,`connect:user:${a}`]);
  assert.ok(await scalar('select count(*) from realtime.messages')>0);checks++;
  for(const topic of [`connect:user:${b}`,'connect:user:not-a-uuid',`connect:user:${a}:extra`]){
    await db.query("select set_config('realtime.topic',$1,false)",[topic]);
    assert.equal(await scalar('select count(*) from realtime.messages'),0);checks++;
    await denied('insert into realtime.messages(extension,topic)values($1,$2)',[extension,topic]);
  }
}
await db.query("select set_config('realtime.topic',$1,false)",[`user:${a}`]);await db.query("insert into realtime.messages(extension,topic)values('broadcast',$1)",[`user:${a}`]);checks++;
await denied('select public.player_revoke_device($1)',[dbb]);
await db.query('select public.player_revoke_device($1)',[da]);
assert.equal(await scalar('select public.player_session_allowed()'),false);checks++;
await denied("insert into public.player_devices(user_id,device_id,name,platform,client_version)values($1,$2,'bypass','web','0.5.0')",[a,crypto.randomUUID()]);
await db.query("select set_config('realtime.topic',$1,false)",[`connect:user:${a}`]);await denied("insert into realtime.messages(extension,topic)values('presence',$1)",[`connect:user:${a}`]);
await user(b,sb);assert.equal(await scalar('select count(*) from public.player_listen_events'),0);checks++;
await db.exec('reset role;set role anon');await denied('select * from public.player_listen_events');
await db.exec('reset role');assert.deepEqual((await db.query("select policyname,qual,with_check from pg_policies where policyname like 'launcher_%' order by policyname")).rows,policies);checks++;
await db.query('delete from auth.users where id=$1',[a]);assert.equal(await scalar('select count(*) from public.player_listen_events'),0);checks++;
await db.exec(await readFile('backend-deployment/rollback/remove-player.sql','utf8'));assert.equal(await scalar("select count(*) from pg_tables where schemaname='public' and tablename like 'player_%'"),0);checks++;
assert.deepEqual((await db.query("select policyname,qual,with_check from pg_policies where policyname like 'launcher_%' order by policyname")).rows,policies);checks++;
await db.close();console.log(`Passed ${checks} local PostgreSQL ownership, RLS, Broadcast/Presence policy, deduplication, CAS, revocation and rollback checks. Supabase WebSocket authorization still requires deployed integration tests.`);
