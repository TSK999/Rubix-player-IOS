import { expect, it } from 'vitest';
import { applyMediaSpeed, normalizeSpeed } from './speed';
it('binds real media playback rate and pitch preservation, without loading another source', () => {
  const media = {
    playbackRate: 1,
    defaultPlaybackRate: 1,
    preservesPitch: true,
  } as HTMLMediaElement;
  for (const speed of [0.5, 0.8, 1, 1.25, 1.5]) {
    applyMediaSpeed(media, { speed, preservePitch: false });
    expect(media.playbackRate).toBe(speed);
    expect(media.preservesPitch).toBe(false);
  }
  applyMediaSpeed(media, { speed: 0.75, preservePitch: true });
  expect(media.preservesPitch).toBe(true);
  expect(media.playbackRate).toBe(0.75);
  expect(normalizeSpeed(0.823)).toBe(0.8);
  expect(normalizeSpeed(2)).toBe(1.5);
  expect(normalizeSpeed(NaN)).toBe(1);
});
it('reports unsupported pitch control rather than pretending to apply it', () => {
  const media = { playbackRate: 1, defaultPlaybackRate: 1 } as HTMLMediaElement;
  expect(() => applyMediaSpeed(media, { speed: 0.8, preservePitch: false })).toThrow('WebView2');
  expect(media.playbackRate).toBe(1);
});
