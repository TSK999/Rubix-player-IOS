import { describe, expect, it } from 'vitest';
import { activeLyric, type LyricLine } from './library';
const lines: LyricLine[] = [
  { time: 1, text: 'One' },
  { time: 4, text: 'Two' },
  { time: 8, text: '' },
  { time: 12, text: 'Three' },
];
describe('lyrics follow the existing source clock', () => {
  it('selects lines and instrumental gaps using ordered timestamps', () => {
    expect(activeLyric(lines, 0, 0)).toBe(-1);
    expect(activeLyric(lines, 1, 0)).toBe(0);
    expect(activeLyric(lines, 7.999, 0)).toBe(1);
    expect(activeLyric(lines, 9, 0)).toBe(2);
    expect(activeLyric(lines, 100, 0)).toBe(3);
    expect(activeLyric([], 100, 0)).toBe(-1);
  });
  it('seeks backwards immediately without maintaining another clock', () => {
    expect(activeLyric(lines, 12.5, 0)).toBe(3);
    expect(activeLyric(lines, 2, 0)).toBe(0);
  });
  it('uses source seconds at every playback speed and freezes at paused time', () => {
    for (const _speed of [0.5, 1, 1.5, 2]) expect(activeLyric(lines, 5, 0)).toBe(1);
    for (let i = 0; i < 100; i++) expect(activeLyric(lines, 5, 0)).toBe(1);
  });
  it('applies positive and negative per-recording timing offsets', () => {
    expect(activeLyric(lines, 4.5, 1)).toBe(0);
    expect(activeLyric(lines, 3.5, -1)).toBe(1);
  });
  it('starts from the next recording instead of retaining the previous line', () => {
    expect(activeLyric(lines, 15, 0)).toBe(3);
    expect(activeLyric([{ time: 2, text: 'New recording' }], 0, 0)).toBe(-1);
  });
});
