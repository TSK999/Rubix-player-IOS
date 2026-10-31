// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useEffect, StrictMode } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { iosPlayback } from './ios-fixtures';
import { webDefaults } from '../src/platforms/preferences';
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  restore: vi.fn(),
  session: vi.fn(),
  albums: vi.fn(),
}));
vi.mock('../src/platforms/ios/adapter', () => ({
  iosAdapter: { read: mocks.read, restore: mocks.restore, session: mocks.session },
}));
vi.mock('../src/services/navidrome/api', async (original) => {
  const value = await original<typeof import('../src/services/navidrome/api')>();
  return { ...value, library: { ...value.library, albums: mocks.albums } };
});
let startup: typeof import('../src/platforms/ios/startup');
let state: typeof import('../src/startup/state');
let app: typeof import('../src/stores/app');
const nativeState = () => ({
  endpoint: '',
  recoveredPreferences: false,
  info: {
    name: 'Rubix Player',
    version: '0.3.0',
    build: '42',
    bundleIdentifier: 'com.rubix.player',
  },
  snapshot: {
    connected: false,
    server: null,
    preferences: webDefaults(),
    mediaBaseUrl: '',
    version: '0.3.0',
    restoreError: null,
  },
});
beforeEach(async () => {
  vi.resetModules();
  mocks.read.mockReset().mockResolvedValue(nativeState());
  mocks.restore
    .mockReset()
    .mockResolvedValue({ session: { sequence: 1, status: 'signed-out' }, playback: iosPlayback() });
  mocks.session
    .mockReset()
    .mockImplementation(
      async () =>
        (await mocks.restore.mock.results.at(-1)?.value)?.session ?? {
          sequence: 0,
          status: 'signed-out',
        },
    );
  mocks.albums.mockReset().mockResolvedValue([]);
  document.body.innerHTML = '';
  startup = await import('../src/platforms/ios/startup');
  state = await import('../src/startup/state');
  app = await import('../src/stores/app');
});
afterEach(async () => {
  (await import('../src/services/navidrome/api')).queryClient.clear();
  cleanup();
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
});
it('initializes once under Strict Mode without declaring audio or server connection ready', async () => {
  function Launch() {
    useEffect(() => {
      void startup.startIOSStartup();
    }, []);
    return null;
  }
  render(
    <StrictMode>
      <Launch />
    </StrictMode>,
  );
  await waitFor(() => expect(state.useStartup.getState().complete).toBe(true));
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(state.useStartup.getState().phase).toBe('no-server');
  expect(app.useApp.getState().snapshot?.connected).toBe(false);
  expect(app.useApp.getState().booting).toBe(false);
});
it('surfaces native initialization failure and allows a real retry', async () => {
  mocks.read.mockRejectedValueOnce(Error('Native settings unavailable.'));
  await startup.startIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({
    phase: 'error',
    complete: false,
    detail: 'Native settings unavailable.',
  });
  await startup.retryIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({ phase: 'no-server', complete: true });
  expect(mocks.read).toHaveBeenCalledTimes(2);
});
it('bounds an unresponsive bridge and ignores a late completion', async () => {
  vi.useFakeTimers();
  let resolve!: (value: ReturnType<typeof nativeState>) => void;
  mocks.read.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const work = startup.startIOSStartup();
  await vi.advanceTimersByTimeAsync(8001);
  await work;
  expect(state.useStartup.getState().phase).toBe('error');
  resolve(nativeState());
  await Promise.resolve();
  expect(state.useStartup.getState().phase).toBe('error');
});
it('continues with a truthful recovery status when native preferences were corrupt', async () => {
  mocks.read.mockResolvedValueOnce({ ...nativeState(), recoveredPreferences: true });
  await startup.startIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({ complete: true, phase: 'no-server' });
  expect(state.useStartup.getState().detail).toContain('replaced with defaults');
});

it('checks native connectivity and warms the real library without autoplay', async () => {
  mocks.read.mockResolvedValueOnce({
    ...nativeState(),
    endpoint: 'https://music.example.ts.net:8443',
  });
  mocks.restore.mockResolvedValueOnce({
    session: {
      sequence: 2,
      status: 'authenticated',
      username: 'listener',
      namespace: 'a'.repeat(64),
    },
    playback: iosPlayback(),
  });
  await startup.startIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({ phase: 'ready', complete: true });
  expect(mocks.restore).toHaveBeenCalledTimes(1);
  expect(mocks.albums).toHaveBeenCalledTimes(1);
  expect(app.useApp.getState().snapshot?.connected).toBe(true);
});
it('opens cached offline mode without declaring Ready when restoration cannot connect', async () => {
  mocks.read.mockResolvedValueOnce({
    ...nativeState(),
    endpoint: 'https://music.example.ts.net:8443',
  });
  mocks.restore.mockResolvedValueOnce({
    session: {
      sequence: 2,
      status: 'offline',
      username: 'listener',
      namespace: 'a'.repeat(64),
      message: 'Cannot reach the server.',
    },
    playback: iosPlayback(),
  });
  await startup.startIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({
    phase: 'connection-unavailable',
    complete: true,
  });
  expect(mocks.albums).not.toHaveBeenCalled();
  expect(app.useApp.getState().snapshot?.connected).toBe(false);
  expect(app.useApp.getState().booting).toBe(false);
});
it('does not claim Ready when library loading falls back to cached offline data', async () => {
  mocks.read.mockResolvedValueOnce({
    ...nativeState(),
    endpoint: 'https://music.example.ts.net:8443',
  });
  mocks.restore.mockResolvedValueOnce({
    session: {
      sequence: 2,
      status: 'authenticated',
      username: 'listener',
      namespace: 'a'.repeat(64),
    },
    playback: iosPlayback(),
  });
  mocks.albums.mockResolvedValueOnce([{ id: 'cached', name: 'Cached album' }]);
  mocks.session.mockResolvedValueOnce({
    sequence: 3,
    status: 'offline',
    username: 'listener',
    namespace: 'a'.repeat(64),
  });
  await startup.startIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({
    phase: 'connection-unavailable',
    complete: true,
  });
  expect(app.useApp.getState().snapshot?.connected).toBe(false);
  expect(
    (await import('../src/services/navidrome/api')).queryClient.getQueryData([
      'albums',
      'home-newest',
    ]),
  ).toEqual([{ id: 'cached', name: 'Cached album' }]);
});
it('dismisses the overlay with a recoverable error when library loading fails', async () => {
  mocks.read.mockResolvedValueOnce({
    ...nativeState(),
    endpoint: 'https://music.example.ts.net:8443',
  });
  mocks.restore.mockResolvedValueOnce({
    session: {
      sequence: 2,
      status: 'authenticated',
      username: 'listener',
      namespace: 'a'.repeat(64),
    },
    playback: iosPlayback(),
  });
  mocks.albums.mockRejectedValueOnce(Error('Library unavailable.'));
  await startup.startIOSStartup();
  expect(state.useStartup.getState()).toMatchObject({
    phase: 'library-unavailable',
    complete: true,
    detail: 'Library unavailable.',
  });
  expect(app.useApp.getState().booting).toBe(false);
});
