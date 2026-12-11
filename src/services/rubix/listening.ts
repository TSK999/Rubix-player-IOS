import { create } from 'zustand';
import { usePlayback, type PlaybackState } from '../../stores/playback';
import { useApp } from '../../stores/app';
import { library } from '../navidrome/api';
import { rubixClient } from './client';
import { useRubixAccount } from './auth';
import { deviceIdentity, linkedServer } from './identity';
import { eventUUID, localListens, storeListen, markListenSynced } from './outbox';
import type { ListenRow } from './database.types';
export const useListening = create<{ status: string; pending: number; total: number; scrobble: ListenRow['scrobble_status']; playbackSessionId: string | null }>(()=>({status:'Local playback',pending:0,total:0,scrobble:'pending',playbackSessionId:null}));
export class ListeningClock {
  private previous: { now: number; position: number; status: string } | null = null;
  sample(now: number, position: number, status: string, speed = 1) {
    const previous = this.previous; this.previous = { now,position,status };
    if (!previous || previous.status !== 'playing' || status !== 'playing') return 0;
    const elapsed = Math.max(0,(now-previous.now)/1000), progress = position-previous.position;
    // Discontinuities (seek, suspend, buffering) never become listening time.
    if (elapsed > 2.5 || progress <= 0 || progress > elapsed*speed+0.75) return 0;
    return Math.min(elapsed,progress/Math.max(0.5,speed));
  }
}
let inherited = { session: '', seconds: 0, scrobble: 'pending' as ListenRow['scrobble_status'] };
export function adoptListeningSession(session: string, seconds: number, scrobble: ListenRow['scrobble_status']) {
  inherited = { session,seconds,scrobble };
  useListening.setState({ playbackSessionId:session,total:seconds,scrobble });
}
export function startListeningRecorder() {
  let disposed = false, busy = false, active: ListenRow | null = null;
  let context = '', clock = new ListeningClock(), nativeBaseline: number | undefined;
  let lastSave = 0, backoff = 1000, retryAt = 0, flushing = false;
  let scrobbleInFlight = false;
  const sessionId = (state: PlaybackState) => state.playbackSessionId ?? null;
  async function checkpoint() { if (active) await storeListen({ ...active,updated_at:new Date().toISOString() },true,nativeBaseline); }
  async function scrobble() {
    if (!active || scrobbleInFlight || active.scrobble_status !== 'pending' || !active.duration_seconds
      || useListening.getState().total < Math.min(active.duration_seconds/2,240)) return;
    const event = active, user = useRubixAccount.getState().session?.user.id;
    if (event.user_id !== user || !navigator.onLine) return;
    scrobbleInFlight = true;
    try {
      // Unique session claim prevents source and destination from submitting the same handoff.
      const { data: claimed,error } = await rubixClient().rpc('player_claim_scrobble',{session_id:event.playback_session_id,server:event.server_id,track:event.track_id,device:event.device_id});
      if (error) return; // Local playback never waits for cloud deployment/availability.
      if (claimed) {
        // Persist an uncertainty marker before the non-idempotent Navidrome request. On an
        // ambiguous failure we prefer at-most-once submission; do not silently double-scrobble.
        event.scrobble_status = 'uncertain'; await checkpoint();
        await library.scrobble({id:event.track_id,title:event.title},true,Date.parse(event.started_at));
        event.scrobble_status = 'submitted';
      } else event.scrobble_status = 'uncertain';
      if (active === event) useListening.setState({scrobble:event.scrobble_status});
      await storeListen({...event},true,nativeBaseline);
    } catch { if (active === event) useListening.setState({scrobble:event.scrobble_status}); }
    finally { scrobbleInFlight = false; }
  }
  async function sample() {
    if (busy || disposed) return; busy = true;
    try {
      const state = usePlayback.getState(), user = useRubixAccount.getState().session?.user.id;
      const server = user ? linkedServer(user) : null, session = sessionId(state), track = state.queue[state.index]?.track;
      const next = user && server && session && track ? `${user}:${server}:${session}` : '';
      if (next !== context) {
        await checkpoint(); context = next; active = null; clock = new ListeningClock();
        nativeBaseline = state.listenedSeconds;
        if (user && server && session && track && next) {
          const id = await eventUUID(user,session,deviceIdentity());
          const old = (await localListens(user)).find(x=>x.event.event_id===id);
          if (disposed || user !== useRubixAccount.getState().session?.user.id) return;
          active = old?.event ?? {user_id:user,event_id:id,playback_session_id:session,server_id:server,device_id:deviceIdentity(),track_id:track.id,
            title:track.title.slice(0,1024),artist:(track.artist??'').slice(0,1024),album:(track.album??'').slice(0,1024),started_at:new Date().toISOString(),
            listened_seconds:0,duration_seconds:state.duration,completed:false,scrobble_status:inherited.session===session ? inherited.scrobble : 'pending',updated_at:new Date().toISOString()};
          nativeBaseline = old?.nativeBaseline ?? state.listenedSeconds;
        }
      }
      if (!active || !track) { useListening.setState({ playbackSessionId:null,total:0 }); return; }
      let delta = clock.sample(performance.now(),state.time,state.status,useApp.getState().snapshot?.preferences.audio.speed??1);
      if (state.listenedSeconds !== undefined && nativeBaseline !== undefined) {
        delta = Math.max(0,state.listenedSeconds-nativeBaseline); nativeBaseline = state.listenedSeconds;
      }
      active.listened_seconds += delta; active.duration_seconds = state.duration;
      active.completed ||= state.status === 'stopped' && state.duration > 0 && state.time >= state.duration-0.5;
      useListening.setState({ total:active.listened_seconds+(inherited.session===active.playback_session_id?inherited.seconds:0),scrobble:active.scrobble_status,playbackSessionId:active.playback_session_id });
      if (performance.now()-lastSave>5000 || state.status!=='playing') { await checkpoint(); lastSave=performance.now(); }
      void scrobble();
    } catch { useListening.setState({status:'Listening history could not be saved. Check device storage.'}); }
    finally { busy = false; }
  }
  async function flush() {
    if (flushing || disposed || Date.now()<retryAt || !navigator.onLine) return;
    const user = useRubixAccount.getState().session?.user.id; if (!user) return;
    flushing = true;
    try {
      const pending = (await localListens(user)).filter(r=>r.pending);
      useListening.setState({pending:pending.length});
      for (const {event} of pending.slice(0,50)) {
        if (disposed || useRubixAccount.getState().session?.user.id !== user) return;
        const {error} = await rubixClient().from('player_listen_events').upsert(event,{onConflict:'user_id,event_id'});
        if (error) throw error;
        await markListenSynced(user,event.event_id,event.listened_seconds);
      }
      backoff = 1000; retryAt = 0;
      useListening.setState({status:pending.length>50?'Syncing listening history…':'Listening history synced',pending:Math.max(0,pending.length-50)});
    } catch {
      retryAt=Date.now()+backoff; backoff=Math.min(60000,backoff*2);
      useListening.setState({status:'Listening history saved on this device. Cloud sync pending.'});
    } finally { flushing = false; }
  }
  const sampleTimer = setInterval(()=>void sample(),500), syncTimer=setInterval(()=>void flush(),10000);
  const online=()=>{ retryAt=0;void flush(); }, hidden=()=>{void sample().then(checkpoint);};
  window.addEventListener('online',online); document.addEventListener('visibilitychange',hidden);
  return ()=>{disposed=true;clearInterval(sampleTimer);clearInterval(syncTimer);window.removeEventListener('online',online);document.removeEventListener('visibilitychange',hidden);void checkpoint().catch(()=>{});};
}
