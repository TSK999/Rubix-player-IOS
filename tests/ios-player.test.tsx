// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { iosBridge, iosPlayback } from './ios-fixtures';
import type { RubixShellBridge } from '../src/platforms/ios/contracts';
const mocks = vi.hoisted(() => ({ bridge: {} as RubixShellBridge }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
  registerPlugin: () => mocks.bridge,
}));
let native: typeof import('../src/platforms/ios/player');
let playback: typeof import('../src/stores/playback');
beforeEach(async () => {
  vi.resetModules();
  mocks.bridge = iosBridge();
  native = await import('../src/platforms/ios/player');
  playback = await import('../src/stores/playback');
});
afterEach(() => vi.unstubAllGlobals());
const queue = [{ key: 'one', track: { id: 'one', title: 'One' } }];
it('applies compact native source-time events without copying the queue or advancing a JS clock', () => {
  native.applyNativePlayback(iosPlayback({ sequence: 10, queue, index: 0, status: 'playing' }));
  native.applyNativePosition({
    sequence: 11,
    entryKey: 'one',
    time: 2.5,
    duration: 8,
    status: 'playing',
    downloadBytes: 0,
  });
  expect(playback.usePlayback.getState().time).toBe(2.5);
  expect(playback.usePlayback.getState().queue).toBe(queue);
  expect(native.useIOSPlayback.getState().native?.queue).toBe(queue);
  expect(mocks.bridge.playback).not.toHaveBeenCalled();
});
it('rejects stale position and full-state replies after a seek or track change', () => {
  native.applyNativePlayback(iosPlayback({ sequence: 20, queue, index: 0, time: 5 }));
  native.applyNativePosition({
    sequence: 19,
    entryKey: 'one',
    time: 1,
    duration: 8,
    status: 'playing',
    downloadBytes: 0,
  });
  native.applyNativePlayback(iosPlayback({ sequence: 18, time: 0 }));
  expect(playback.usePlayback.getState().time).toBe(5);
  expect(playback.usePlayback.getState().queue).toBe(queue);
});
it('serializes native commands and never creates a browser audio source', async () => {
  const audio = vi.fn(),
    context = vi.fn();
  vi.stubGlobal('Audio', audio);
  vi.stubGlobal('AudioContext', context);
  const first = native.nativePlaybackCommand({ command: 'seek', time: 2 });
  const second = native.nativePlaybackCommand({ command: 'pause' });
  await Promise.all([first, second]);
  expect(vi.mocked(mocks.bridge.playback).mock.calls.map(([v]) => v.command)).toEqual([
    'seek',
    'pause',
  ]);
  expect(audio).not.toHaveBeenCalled();
  expect(context).not.toHaveBeenCalled();
});
it('drops queued commands and late replies when the account changes', async () => {
  let resolve!: (v: ReturnType<typeof iosPlayback>) => void;
  vi.mocked(mocks.bridge.playback).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const first = native.nativePlaybackCommand({ command: 'play' });
  await vi.waitFor(() => expect(mocks.bridge.playback).toHaveBeenCalledTimes(1));
  const second = native.nativePlaybackCommand({ command: 'next' });
  native.invalidatePlaybackCommands();
  resolve(iosPlayback({ sequence: 99, status: 'playing' }));
  await Promise.all([first, second]);
  expect(mocks.bridge.playback).toHaveBeenCalledTimes(1);
  expect(native.useIOSPlayback.getState().native).toBeNull();
});
it('reconciles a changed native queue from a snapshot instead of loading a stale JS queue', async () => {
  native.applyNativePlayback(iosPlayback({ sequence: 1, queue, index: 0 }));
  vi.mocked(mocks.bridge.playbackState).mockResolvedValueOnce(
    iosPlayback({
      sequence: 3,
      queue: [{ key: 'two', track: { id: 'two', title: 'Two' } }],
      index: 0,
      status: 'playing',
    }),
  );
  native.applyNativePosition({
    sequence: 2,
    entryKey: 'two',
    time: 1,
    duration: 8,
    status: 'playing',
    downloadBytes: 0,
  });
  await vi.waitFor(() => expect(playback.usePlayback.getState().queue[0].key).toBe('two'));
  expect(mocks.bridge.playback).not.toHaveBeenCalled();
});
