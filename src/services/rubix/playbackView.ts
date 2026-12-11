import { useEffect, useState } from 'react';
import { usePlayback, type PlaybackState } from '../../stores/playback';
import { useConnect } from './connect';
import { interpolatePosition, type ConnectState } from './protocol';
const queues = new WeakMap<ConnectState, PlaybackState['queue']>();
function remoteView(remote: ConnectState): PlaybackState {
  let queue = queues.get(remote);
  if (!queue) {
    queue = remote.queue.map((track, index) => ({
      key: `${remote.playbackSessionId}:${index}`,
      track,
    }));
    queues.set(remote, queue);
  }
  return {
    queue,
    index: remote.index,
    status: remote.status,
    time: interpolatePosition(remote),
    duration: remote.duration,
    volume: remote.volume,
    shuffle: remote.shuffle,
    repeat: remote.repeat,
    error: null,
    recent: [],
    quality: 'original',
    playbackSessionId: remote.playbackSessionId,
  };
}
function snapshot() {
  const connect = useConnect.getState(),
    remote = connect.target ? connect.states[connect.target] : undefined;
  return remote ? remoteView(remote) : usePlayback.getState();
}
/** Present authoritative remote state without overwriting the actual local playback store. */
export const usePlaybackView = Object.assign(
  function usePlaybackView<T>(selector: (state: PlaybackState) => T): T {
    const local = usePlayback(selector),
      remote = useConnect((s) => (s.target ? s.states[s.target] : undefined));
    const [, redraw] = useState(0);
    useEffect(() => {
      if (!remote || remote.status !== 'playing') return;
      const timer = setInterval(() => redraw((n) => n + 1), 500);
      return () => clearInterval(timer);
    }, [remote]);
    return remote ? selector(remoteView(remote)) : local;
  },
  { getState: snapshot, setState: usePlayback.setState, subscribe: usePlayback.subscribe },
);
