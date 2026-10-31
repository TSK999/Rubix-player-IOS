// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useEffect, StrictMode } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { webDefaults } from '../src/platforms/preferences';
const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../src/platforms/ios/adapter', () => ({ iosAdapter: { read: mocks.read } }));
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
  document.body.innerHTML = '';
  startup = await import('../src/platforms/ios/startup');
  state = await import('../src/startup/state');
  app = await import('../src/stores/app');
});
afterEach(() => {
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
  expect(state.useStartup.getState().phase).toBe('shell-ready');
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
  expect(state.useStartup.getState()).toMatchObject({ phase: 'shell-ready', complete: true });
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
  expect(state.useStartup.getState()).toMatchObject({ complete: true, phase: 'shell-ready' });
  expect(state.useStartup.getState().detail).toContain('replaced with defaults');
});
