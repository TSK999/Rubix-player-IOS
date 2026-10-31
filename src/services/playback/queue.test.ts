import { describe, expect, it } from 'vitest';
import { entries, nextIndex, removeEntry, shuffleTail } from './queue';

const queue = () => entries(['a', 'b', 'b', 'c', 'd'].map((id) => ({ id, title: id })));
describe('queue transitions', () => {
  it('distinguishes duplicates and keeps the current track when removing an earlier entry', () => {
    const q = queue();
    expect(new Set(q.map((e) => e.key)).size).toBe(5);
    const result = removeEntry(q, 2, q[1].key);
    expect(result.index).toBe(1);
    expect(result.queue[result.index].key).toBe(q[2].key);
    expect(result.replaced).toBe(false);
  });
  it('advances or stops correctly at queue boundaries', () => {
    expect(nextIndex(4, 5, 'off', true)).toBeNull();
    expect(nextIndex(4, 5, 'all', true)).toBe(0);
    expect(nextIndex(2, 5, 'one', true)).toBe(2);
    expect(nextIndex(2, 5, 'one', false)).toBe(3);
    expect(nextIndex(-1, 0, 'all', true)).toBeNull();
  });
  it('only shuffles unplayed tracks and preserves every queue entry', () => {
    const q = queue();
    const shuffled = shuffleTail(q, 1, () => 0);
    expect(shuffled.slice(0, 2)).toEqual(q.slice(0, 2));
    expect(shuffled.map((e) => e.key).sort()).toEqual(q.map((e) => e.key).sort());
  });
  it('moves to the adjacent entry when the current entry is removed', () => {
    const q = queue();
    const result = removeEntry(q, 2, q[2].key);
    expect(result.replaced).toBe(true);
    expect(result.queue[result.index].key).toBe(q[3].key);
    expect(removeEntry([q[0]], 0, q[0].key).index).toBe(-1);
  });
});
