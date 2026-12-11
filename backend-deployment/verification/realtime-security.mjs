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
