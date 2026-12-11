import { accountKey } from './adapter';
import { usePlayback } from '../../stores/playback';
import { player } from '../../services/playback/engine';
import { UUID } from '../../services/rubix/protocol';
import { entries } from '../../services/playback/queue';
import type { Track } from '../../types/music';
export function restoreWebQueue() {
  try {
    const data = JSON.parse(localStorage.getItem(`rubix.web.queue:${accountKey()}`) ?? 'null');
    if (!data || !Array.isArray(data.tracks)) return;
    const tracks = data.tracks
      .filter((t: Track) => t && typeof t.id === 'string' && typeof t.title === 'string')
      .slice(0, 1000);
    const queue = entries(tracks);
    const index = Math.max(
      0,
      Math.min(queue.length - 1, Number.isInteger(data.index) ? data.index : 0),
    );
    usePlayback.setState({
      queue,
      index: queue.length ? index : -1,
      shuffle: data.shuffle === true,
      repeat: ['off', 'all', 'one'].includes(data.repeat) ? data.repeat : 'off',
    });
    if (queue.length) {
      player.playIndex(index, false);
      if (typeof data.playbackSessionId === 'string' && UUID.test(data.playbackSessionId))
        usePlayback.setState({ playbackSessionId: data.playbackSessionId });
      if (Number.isFinite(data.time) && data.time >= 0) player.seek(data.time);
    }
  } catch {
    /* Evicted/corrupt queues start empty. No autoplay on reload. */
  }
}
export function persistWebQueue() {
  return usePlayback.subscribe((s, p) => {
    if (
      s.queue === p.queue &&
      s.index === p.index &&
      s.shuffle === p.shuffle &&
      s.repeat === p.repeat &&
      s.playbackSessionId === p.playbackSessionId &&
      Math.floor(s.time / 5) === Math.floor(p.time / 5)
    )
      return;
    try {
      localStorage.setItem(
        `rubix.web.queue:${accountKey()}`,
        JSON.stringify({
          tracks: s.queue.slice(0, 1000).map((x) => {
            const { path: _path, ...track } = x.track;
            return track;
          }),
          index: s.index,
          playbackSessionId: s.playbackSessionId,
          time: s.time,
          shuffle: s.shuffle,
          repeat: s.repeat,
        }),
      );
    } catch {
      /* Playback remains available if storage fills. */
    }
  });
}
