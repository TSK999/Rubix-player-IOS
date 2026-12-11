import { localListens } from './outbox';
import { deviceIdentity } from './identity';
import { rubixClient } from './client';
import type { ListenRow } from './database.types';
import { player } from '../../services/playback/engine';
import { usePlayback } from '../../stores/playback';
import { useApp } from '../../stores/app';
import { library } from '../navidrome/api';
import { useRubixAccount } from './auth';
import { linkedServer, capabilities } from './identity';
import { adoptListeningSession } from './listening';
import type { ConnectCommand, ConnectState } from './protocol';
export function waitForPlayback(
  predicate: (s: ReturnType<typeof usePlayback.getState>) => boolean,
  timeout = 12000,
) {
  return new Promise<void>((resolve, reject) => {
    if (predicate(usePlayback.getState())) {
      resolve();
      return;
    }
    let off = () => {};
    const timer = setTimeout(() => {
      off();
      reject(Error('The playback device did not confirm the requested state.'));
    }, timeout);
    off = usePlayback.subscribe((s) => {
      if (s.status === 'error') {
        clearTimeout(timer);
        off();
        reject(Error(s.error ?? 'Playback failed.'));
      } else if (predicate(s)) {
        clearTimeout(timer);
        off();
        resolve();
      }
    });
  });
}
export async function pauseLocal() {
  player.pause();
  await waitForPlayback((s) => s.status !== 'playing' && s.status !== 'loading');
}
export async function resumeLocal() {
  player.resume();
  await waitForPlayback((s) => s.status === 'playing');
}
export async function verifyDestination(state: ConnectState) {
  const user = useRubixAccount.getState().session?.user.id;
  if (!user || linkedServer(user) !== state.serverId || !useApp.getState().snapshot?.connected)
    throw Error('Link this device to the same music server and reconnect before transferring.');
  if (!state.track || state.index < 0 || !state.queue[state.index])
    throw Error('Select a track before transferring.');
  const available = capabilities();
  if (
    (state.audio.eqEnabled && !available.includes('eq')) ||
    (state.audio.reverbEnabled && !available.includes('reverb'))
  )
    throw Error('This device does not support the active audio effects.');
  await library.song(state.track.id); // Local credentials; no credential-bearing URL is sent.
}
export async function applyTransferredState(state: ConnectState) {
  await verifyDestination(state);
  await pauseLocal();
  const user = useRubixAccount.getState().session!.user.id,
    device = deviceIdentity();
  let prior: ListenRow | undefined = (await localListens(user)).find(
    (x) => x.event.playback_session_id === state.playbackSessionId && x.event.device_id === device,
  )?.event;
  if (!prior) {
    const { data, error } = await rubixClient()
      .from('player_listen_events')
      .select('*')
      .eq('user_id', user)
      .eq('playback_session_id', state.playbackSessionId)
      .eq('device_id', device)
      .maybeSingle();
    if (error) throw Error('Previous listening segment could not be verified. Retry the transfer.');
    prior = data ?? undefined;
  }
  if (prior && (prior.server_id !== state.serverId || prior.track_id !== state.track?.id))
    throw Error('The previous listening session belongs to another server or track.');
  const inherited = Math.max(0, state.listenedSeconds - (prior?.listened_seconds ?? 0));
  await player.loadRemoteQueue(state.queue, state.index, false);
  if (import.meta.env.VITE_PLATFORM === 'ios') {
    const { nativePlaybackCommand } = await import('../../platforms/ios/player');
    if (prior) {
      const { RubixShell } = await import('../../platforms/ios/adapter');
      await RubixShell.restoreListening?.({ event: prior });
    }
    await nativePlaybackCommand({
      command: 'session',
      id: state.playbackSessionId,
      inherited,
      scrobble: state.scrobbleStatus,
    });
  } else usePlayback.setState({ playbackSessionId: state.playbackSessionId });
  adoptListeningSession(
    state.playbackSessionId,
    inherited,
    state.scrobbleStatus,
    state.listenedSeconds,
  );
  await useApp.getState().updateAudio(state.audio);
  if (usePlayback.getState().shuffle !== state.shuffle) player.toggleShuffle();
  for (let i = 0; i < 3 && usePlayback.getState().repeat !== state.repeat; i++) {
    player.cycleRepeat();
    if (import.meta.env.VITE_PLATFORM === 'ios') await new Promise<void>((r) => setTimeout(r, 50));
  }
  player.setVolume(state.volume);
  player.seek(state.position);
  await waitForPlayback((s) => Math.abs(s.time - state.position) < 1.5);
  if (state.status === 'playing' || state.status === 'loading') await resumeLocal();
}
export async function applyLocalCommand(command: ConnectCommand) {
  const p = command.payload,
    available = capabilities();
  const required = (
    {
      play: 'playback',
      pause: 'playback',
      next: 'queue',
      previous: 'queue',
      seek: 'seek',
      volume: 'volume',
      shuffle: 'shuffle',
      repeat: 'repeat',
      queue: 'queue',
      speed: 'speed',
      effects: 'eq',
    } as const
  )[command.type as 'play'];
  if (required && !available.includes(required))
    throw Error('The playback device does not support this control.');
  const current = usePlayback.getState();
  if (command.playbackSessionId && current.playbackSessionId !== command.playbackSessionId)
    throw Error('The playback session changed. Refresh the target state.');
  switch (command.type) {
    case 'play':
      await resumeLocal();
      break;
    case 'pause':
      await pauseLocal();
      break;
    case 'next': {
      const old = current.playbackSessionId;
      player.next();
      await waitForPlayback((s) => s.playbackSessionId !== old || s.status === 'stopped');
      break;
    }
    case 'previous':
      player.previous();
      break;
    case 'seek':
      player.seek(p.position as number);
      await waitForPlayback((s) => Math.abs(s.time - (p.position as number)) < 1.5);
      break;
    case 'volume':
      player.setVolume(p.volume as number);
      await waitForPlayback((s) => Math.abs(s.volume - (p.volume as number)) < 0.01);
      break;
    case 'shuffle':
      if (current.shuffle !== p.shuffle) player.toggleShuffle();
      await waitForPlayback((s) => s.shuffle === p.shuffle);
      break;
    case 'repeat':
      for (let i = 0; i < 3 && usePlayback.getState().repeat !== p.repeat; i++) {
        player.cycleRepeat();
        if (import.meta.env.VITE_PLATFORM === 'ios')
          await new Promise<void>((r) => setTimeout(r, 50));
      }
      await waitForPlayback((s) => s.repeat === p.repeat);
      break;
    case 'speed':
      await useApp
        .getState()
        .updateAudio({ speed: p.speed as number, preservePitch: p.preservePitch as boolean });
      break;
    case 'effects': {
      const audio = p.audio as ConnectState['audio'];
      if (audio.reverbEnabled && !available.includes('reverb'))
        throw Error('Reverb is unavailable on the target device.');
      await useApp.getState().updateAudio(audio);
      break;
    }
    case 'queue': {
      const user = useRubixAccount.getState().session?.user.id;
      if (!user || linkedServer(user) !== p.serverId)
        throw Error('The target is linked to a different music server.');
      const tracks = p.tracks as ConnectState['queue'],
        index = p.index as number;
      const same = tracks[index]?.id === current.queue[current.index]?.track.id;
      const position = current.time,
        playing = current.status === 'playing';
      await player.loadRemoteQueue(tracks, index, false);
      if (same) {
        if (import.meta.env.VITE_PLATFORM === 'ios') {
          const { nativePlaybackCommand } = await import('../../platforms/ios/player');
          if (current.playbackSessionId)
            await nativePlaybackCommand({ command: 'session', id: current.playbackSessionId });
        } else usePlayback.setState({ playbackSessionId: current.playbackSessionId });
        player.seek(position);
        if (playing) await resumeLocal();
      }
      break;
    }
  }
}
