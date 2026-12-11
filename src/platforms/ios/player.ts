import { create } from 'zustand';
import { usePlayback } from '../../stores/playback';
import { useApp, messageOf } from '../../stores/app';
import { RubixShell } from './adapter';
import type { IOSPlaybackCommand, IOSPlaybackState, IOSPlaybackPosition } from './contracts';
import type { Track } from '../../types/music';
export const useIOSPlayback = create<{ native: IOSPlaybackState | null }>(() => ({ native: null }));
export function applyNativePlayback(value: IOSPlaybackState) {
  const previous = useIOSPlayback.getState().native;
  if (previous && value.sequence < previous.sequence) return;
  const state = {
    ...value,
    playbackSessionId: value.playbackSessionId?.toLowerCase(),
    error: value.error ?? null,
  };
  useIOSPlayback.setState({ native: state });
  usePlayback.setState(state);
}
export function resetNativePlayback() {
  useIOSPlayback.setState({ native: null });
}
let accountGeneration = 0,
  resync: Promise<void> | undefined;
export function applyNativePosition(value: IOSPlaybackPosition) {
  const previous = useIOSPlayback.getState().native;
  if (!previous || value.sequence < previous.sequence) return;
  if ((previous.queue[previous.index]?.key ?? null) !== (value.entryKey ?? null)) {
    const stamp = accountGeneration;
    resync ??= RubixShell.playbackState()
      .then((state) => {
        if (stamp === accountGeneration) applyNativePlayback(state);
      })
      .finally(() => {
        resync = undefined;
      });
    void resync.catch(() => {});
    return;
  }
  useIOSPlayback.setState({ native: { ...previous, ...value } });
  usePlayback.setState({
    time: value.time,
    duration: value.duration,
    status: value.status,
    listenedSeconds: value.listenedSeconds,
  });
}
let writes: Promise<void> = Promise.resolve();
export function invalidatePlaybackCommands() {
  accountGeneration += 1;
}
export function nativePlaybackCommand(value: IOSPlaybackCommand): Promise<void> {
  const stamp = accountGeneration;
  const work = writes
    .catch(() => {})
    .then(async () => {
      if (stamp !== accountGeneration) return;
      const result = await RubixShell.playback(value);
      if (stamp === accountGeneration) applyNativePlayback(result);
    });
  writes = work;
  return work;
}
function send(value: IOSPlaybackCommand) {
  void nativePlaybackCommand(value).catch((error) => useApp.getState().notify(messageOf(error)));
}
export const player = {
  loadRemoteQueue(tracks: Track[], index = 0, autoplay = false) {
    return nativePlaybackCommand({
      command: 'loadQueue',
      tracks,
      index,
      autoplay,
      quality: useApp.getState().snapshot?.preferences.streamQuality ?? 'original',
    });
  },
  playTracks(tracks: Track[], index = 0) {
    send({
      command: 'loadQueue',
      tracks,
      index,
      quality: useApp.getState().snapshot?.preferences.streamQuality ?? 'original',
    });
  },
  playIndex(index: number, autoplay = true) {
    send({ command: 'select', index, autoplay });
  },
  enqueue(tracks: Track[], next = false) {
    send({ command: 'enqueue', tracks, next });
  },
  toggle() {
    send({
      command: ['playing', 'loading'].includes(usePlayback.getState().status) ? 'pause' : 'play',
    });
  },
  pause() {
    send({ command: 'pause' });
  },
  resume() {
    send({ command: 'play' });
  },
  stop() {
    send({ command: 'stop' });
  },
  seek(time: number) {
    send({ command: 'seek', time });
  },
  next() {
    send({ command: 'next' });
  },
  previous() {
    send({ command: 'previous' });
  },
  setVolume(volume: number) {
    send({ command: 'volume', volume });
  },
  toggleShuffle() {
    send({ command: 'shuffle', shuffle: !usePlayback.getState().shuffle });
  },
  cycleRepeat() {
    const modes = ['off', 'all', 'one'] as const;
    send({
      command: 'repeat',
      repeat: modes[(modes.indexOf(usePlayback.getState().repeat) + 1) % 3],
    });
  },
  remove(key: string) {
    send({ command: 'remove', key });
  },
  move(key: string, direction: -1 | 1) {
    send({ command: 'move', key, direction });
  },
  clearUpcoming() {
    send({ command: 'clear', upcomingOnly: true });
  },
  clearExceptCurrent() {
    send({ command: 'clear', upcomingOnly: false, exceptCurrent: true });
  },
  clear() {
    send({ command: 'clear', upcomingOnly: false });
  },
};
const contract: Pick<typeof import('../../services/playback/engine').player, keyof typeof player> =
  player;
void contract;
