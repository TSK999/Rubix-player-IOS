import { create } from 'zustand';
import { usePlayback, type PlaybackState } from '../../stores/playback';
import { useApp } from '../../stores/app';
import { library } from '../navidrome/api';
import { rubixClient } from './client';
import { useRubixAccount } from './auth';
import { deviceIdentity, linkedServer } from './identity';
import { eventUUID, localListens, storeListen, markListenSynced } from './outbox';
import type { ListenRow } from './database.types';
export const useListening = create<{
  status: string;
  pending: number;
  total: number;
  scrobble: ListenRow['scrobble_status'];
  playbackSessionId: string | null;
}>(() => ({
  status: 'Local playback',
  pending: 0,
  total: 0,
  scrobble: 'pending',
  playbackSessionId: null,
}));
export class ListeningClock {
  private previous: { now: number; position: number; status: string } | null = null;
  sample(now: number, position: number, status: string, speed = 1) {
    const previous = this.previous;
    this.previous = { now, position, status };
    if (!previous || previous.status !== 'playing' || status !== 'playing') return 0;
    const elapsed = Math.max(0, (now - previous.now) / 1000),
      progress = position - previous.position;
    // Discontinuities (seek, suspend, buffering) never become listening time.
    if (elapsed > 2.5 || progress <= 0 || progress > elapsed * speed + 0.75) return 0;
    return Math.min(elapsed, progress / Math.max(0.5, speed));
  }
}
let inherited = { session: '', seconds: 0, scrobble: 'pending' as ListenRow['scrobble_status'] };
export function adoptListeningSession(
  session: string,
  seconds: number,
  scrobble: ListenRow['scrobble_status'],
  initialTotal = seconds,
) {
  inherited = { session, seconds, scrobble };
  useListening.setState({ playbackSessionId: session, total: initialTotal, scrobble });
}
export function startListeningRecorder() {
  let disposed = false,
    busy = false,
    active: ListenRow | null = null;
  let context = '',
    clock = new ListeningClock(),
    nativeBaseline: number | undefined;
  let lastSave = 0,
    backoff = 1000,
    retryAt = 0,
    flushing = false;
  let scrobbleInFlight = false,
    nativeContext = '',
    nativeReadAt = 0;
  const sessionId = (state: PlaybackState) => state.playbackSessionId ?? null;
  async function checkpoint() {
    if (active)
      await storeListen({ ...active, updated_at: new Date().toISOString() }, true, nativeBaseline);
  }
  async function submitScrobble(event: ListenRow, eligibleSeconds = event.listened_seconds) {
    if (
      event.scrobble_status !== 'pending' ||
      !event.duration_seconds ||
      eligibleSeconds < Math.min(event.duration_seconds / 2, 240)
    )
      return;
    if (
      event.user_id !== useRubixAccount.getState().session?.user.id ||
      linkedServer(event.user_id) !== event.server_id ||
      !navigator.onLine
    )
      return;
    const { data: claimed, error } = await rubixClient().rpc('player_claim_scrobble', {
      session_id: event.playback_session_id,
      server: event.server_id,
      track: event.track_id,
      device: event.device_id,
    });
    if (error) return;
    if (claimed) {
      event.scrobble_status = 'uncertain';
      await storeListen({ ...event }, true, nativeBaseline, eligibleSeconds);
      try {
        if (linkedServer(event.user_id) !== event.server_id) throw Error('Music server changed.');
        await library.scrobble(
          { id: event.track_id, title: event.title },
          true,
          Date.parse(event.started_at),
        );
        event.scrobble_status = 'submitted';
      } catch {
        /* Non-idempotent outcome is uncertain; never silently repeat it. */
      }
    } else event.scrobble_status = 'uncertain';
    await storeListen({ ...event }, true, nativeBaseline, eligibleSeconds);
    if (active === event) useListening.setState({ scrobble: event.scrobble_status });
  }
  async function scrobble() {
    if (!active || scrobbleInFlight) return;
    scrobbleInFlight = true;
    try {
      await submitScrobble(active, useListening.getState().total);
    } catch {
      /* Deferred to outbox retry. */
    } finally {
      scrobbleInFlight = false;
    }
  }
  async function sampleNative(user: string | undefined, server: string | null) {
    const { RubixShell } = await import('../../platforms/ios/adapter');
    const next = user && server ? `${user}:${server}` : '';
    if (next !== nativeContext) {
      await RubixShell.configureListening?.(
        next ? { user, server: server!, device: deviceIdentity() } : {},
      );
      nativeContext = next;
    }
    if (!next || !user || performance.now() - nativeReadAt < 2000) return;
    nativeReadAt = performance.now();
    const result = await RubixShell.listeningEvents?.({ user });
    if (
      !result ||
      disposed ||
      (useRubixAccount.getState().session?.user.id ??
        useRubixAccount.getState().recordingUserId) !== user
    )
      return;
    const existing = new Map((await localListens(user)).map((x) => [x.event.event_id, x]));
    const ids: string[] = [];
    for (const raw of result.events) {
      if (raw.user_id !== user) continue;
      const { eligible_seconds, ...event } = raw;
      const previous = existing.get(event.event_id);
      if (!previous || event.listened_seconds > previous.event.listened_seconds)
        await storeListen(event, true, undefined, eligible_seconds);
      ids.push(event.event_id);
      if (event.playback_session_id === usePlayback.getState().playbackSessionId) {
        const scrobble = previous?.event.scrobble_status ?? event.scrobble_status;
        useListening.setState({
          playbackSessionId: event.playback_session_id,
          total: eligible_seconds ?? event.listened_seconds,
          scrobble,
        });
      }
    }
    await RubixShell.acknowledgeListening?.({ user, ids });
  }
  async function sample() {
    if (busy || disposed) return;
    busy = true;
    try {
      const state = usePlayback.getState(),
        user =
          useRubixAccount.getState().session?.user.id ??
          useRubixAccount.getState().recordingUserId ??
          undefined;
      const server = user ? linkedServer(user) : null;
      if (import.meta.env.VITE_PLATFORM === 'ios') {
        await sampleNative(user, server);
        return;
      }
      const session = sessionId(state),
        track = state.queue[state.index]?.track;
      const next = user && server && session && track ? `${user}:${server}:${session}` : '';
      if (next !== context) {
        await checkpoint();
        context = next;
        active = null;
        clock = new ListeningClock();
        nativeBaseline = state.listenedSeconds;
        if (user && server && session && track && next) {
          const id = await eventUUID(user, session, deviceIdentity());
          const old = (await localListens(user)).find((x) => x.event.event_id === id);
          if (
            disposed ||
            user !==
              (useRubixAccount.getState().session?.user.id ??
                useRubixAccount.getState().recordingUserId)
          )
            return;
          active = old?.event ?? {
            user_id: user,
            event_id: id,
            playback_session_id: session,
            server_id: server,
            device_id: deviceIdentity(),
            track_id: track.id,
            title: track.title.slice(0, 1024),
            artist: (track.artist ?? '').slice(0, 1024),
            album: (track.album ?? '').slice(0, 1024),
            started_at: new Date().toISOString(),
            listened_seconds: 0,
            duration_seconds: state.duration,
            completed: false,
            scrobble_status: inherited.session === session ? inherited.scrobble : 'pending',
            updated_at: new Date().toISOString(),
          };
          nativeBaseline = old?.nativeBaseline ?? state.listenedSeconds;
        }
      }
      if (!active || !track) {
        useListening.setState({ playbackSessionId: null, total: 0 });
        return;
      }
      let delta = clock.sample(
        performance.now(),
        state.time,
        state.status,
        useApp.getState().snapshot?.preferences.audio.speed ?? 1,
      );
      if (state.listenedSeconds !== undefined && nativeBaseline !== undefined) {
        delta = Math.max(0, state.listenedSeconds - nativeBaseline);
        nativeBaseline = state.listenedSeconds;
      }
      active.listened_seconds += delta;
      active.duration_seconds = state.duration;
      active.completed ||=
        state.status === 'stopped' && state.duration > 0 && state.time >= state.duration - 0.5;
      useListening.setState({
        total:
          active.listened_seconds +
          (inherited.session === active.playback_session_id ? inherited.seconds : 0),
        scrobble: active.scrobble_status,
        playbackSessionId: active.playback_session_id,
      });
      if (performance.now() - lastSave > 5000 || state.status !== 'playing') {
        await checkpoint();
        lastSave = performance.now();
      }
      void scrobble();
    } catch {
      useListening.setState({
        status: 'Listening history could not be saved. Check device storage.',
      });
    } finally {
      busy = false;
    }
  }
  async function flush() {
    if (flushing || disposed || Date.now() < retryAt || !navigator.onLine) return;
    const user = useRubixAccount.getState().session?.user.id;
    if (!user) return;
    flushing = true;
    try {
      const pending = (await localListens(user)).filter((r) => r.pending);
      useListening.setState({ pending: pending.length });
      for (const { event, scrobbleTotal } of pending.slice(0, 50)) {
        if (disposed || useRubixAccount.getState().session?.user.id !== user) return;
        await submitScrobble(event, scrobbleTotal ?? event.listened_seconds);
        const { error } = await rubixClient()
          .from('player_listen_events')
          .upsert(event, { onConflict: 'user_id,event_id' });
        if (error) throw error;
        await markListenSynced(user, event.event_id, event.listened_seconds);
      }
      backoff = 1000;
      retryAt = 0;
      useListening.setState({
        status: pending.length > 50 ? 'Syncing listening history…' : 'Listening history synced',
        pending: Math.max(0, pending.length - 50),
      });
    } catch {
      retryAt = Date.now() + backoff;
      backoff = Math.min(60000, backoff * 2);
      useListening.setState({
        status: 'Listening history saved on this device. Cloud sync pending.',
      });
    } finally {
      flushing = false;
    }
  }
  const offCompletion = usePlayback.subscribe((state, previous) => {
    if (
      state.lastCompletedSessionId !== previous.lastCompletedSessionId &&
      active &&
      active.playback_session_id === state.lastCompletedSessionId
    ) {
      active.completed = true;
      void checkpoint().catch(() => {});
    }
  });
  const sampleTimer = setInterval(() => void sample(), 500),
    syncTimer = setInterval(() => void flush(), 10000);
  const online = () => {
      retryAt = 0;
      void flush();
    },
    hidden = () => {
      void sample().then(checkpoint);
    };
  window.addEventListener('online', online);
  document.addEventListener('visibilitychange', hidden);
  return () => {
    disposed = true;
    offCompletion();
    clearInterval(sampleTimer);
    clearInterval(syncTimer);
    window.removeEventListener('online', online);
    document.removeEventListener('visibilitychange', hidden);
    void checkpoint().catch(() => {});
  };
}
