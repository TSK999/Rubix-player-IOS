import type { Track } from '../../types/music';

export interface QueueEntry {
  key: string;
  track: Track;
}
let sequence = 0;
export function entries(tracks: Track[]): QueueEntry[] {
  return tracks.map((track) => ({ key: `${track.id}-${++sequence}`, track }));
}

/** Fisher-Yates over the unplayed tail; duplicate tracks retain separate queue identities. */
export function shuffleTail(
  queue: QueueEntry[],
  current: number,
  random: () => number = Math.random,
): QueueEntry[] {
  const head = queue.slice(0, current + 1);
  const tail = queue.slice(current + 1);
  for (let i = tail.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [tail[i], tail[j]] = [tail[j], tail[i]];
  }
  return [...head, ...tail];
}

export function nextIndex(
  index: number,
  length: number,
  repeat: 'off' | 'all' | 'one',
  automatic: boolean,
): number | null {
  if (!length || index < 0) return null;
  if (automatic && repeat === 'one') return index;
  if (index + 1 < length) return index + 1;
  return repeat === 'all' ? 0 : null;
}

export function removeEntry(
  queue: QueueEntry[],
  index: number,
  key: string,
): { queue: QueueEntry[]; index: number; replaced: boolean } {
  const removed = queue.findIndex((entry) => entry.key === key);
  if (removed < 0) return { queue, index, replaced: false };
  const next = queue.filter((entry) => entry.key !== key);
  return {
    queue: next,
    index: !next.length ? -1 : removed < index ? index - 1 : Math.min(index, next.length - 1),
    replaced: removed === index,
  };
}
