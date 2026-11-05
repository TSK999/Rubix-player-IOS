// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { webDefaults } from '../src/platforms/web/preferences';
import type { Snapshot } from '../src/types/app';

const mocks = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  initialize: vi.fn(),
  albums: vi.fn(),
  favorites: vi.fn(),
  unlisten: vi.fn(),
  listen: vi.fn(),
}));
vi.mock('../src/services/playback/engine', () => ({ player: { initialize: mocks.initialize } }));
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }));
vi.mock('../src/layouts/Titlebar', () => ({ Titlebar: () => null }));
vi.mock('../src/components/audio/Visualizer', () => ({ Visualizer: () => null }));
vi.mock('../src/services/discord', () => ({ startDiscordSync: () => () => {} }));
vi.mock('../src/services/navidrome/api', async (original) => {
  const api = await original<typeof import('../src/services/navidrome/api')>();
  return {
    ...api,
    desktopAvailable: true,
    connection: { ...api.connection, bootstrap: mocks.bootstrap },
    library: { ...api.library, albums: mocks.albums, favorites: mocks.favorites },
  };
});
let startup: typeof import('../src/startup/coordinator');
let app: typeof import('../src/stores/app');
let api: typeof import('../src/services/navidrome/api');
function snapshot(connected = true): Snapshot {
  return {
    connected,
    preferences: webDefaults(),
    server: { url: 'https://music.example/', username: 'listener' },
    mediaBaseUrl: '/media',
    version: '0.3.0',
    restoreError: null,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  document.body.innerHTML = '';
  delete window.__RUBIX_STARTUP__;
  mocks.bootstrap.mockResolvedValue(snapshot());
  mocks.albums.mockResolvedValue([]);
  mocks.favorites.mockResolvedValue({ song: [], album: [], artist: [] });
  mocks.listen.mockResolvedValue(mocks.unlisten);
  startup = await import('../src/startup/coordinator');
  app = await import('../src/stores/app');
  api = await import('../src/services/navidrome/api');
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  api.queryClient.clear();
  window.dispatchEvent(new Event('pagehide'));
  document.body.innerHTML = '';
  document.documentElement.classList.remove('rubix-starting');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('runs once under Strict Mode, warms the existing query cache, and initializes the existing player once', async () => {
  function Launch() {
    useEffect(() => {
      void startup.startDesktopStartup();
    }, []);
    return null;
  }
  render(
    <StrictMode>
      <Launch />
    </StrictMode>,
  );
  await waitFor(() => expect(startup.useStartup.getState().phase).toBe('ready'));
  expect(mocks.bootstrap).toHaveBeenCalledTimes(1);
  expect(mocks.initialize).toHaveBeenCalledTimes(1);
  expect(mocks.albums).toHaveBeenCalledTimes(2);
  expect(mocks.favorites).toHaveBeenCalledTimes(1);
  expect(api.queryClient.getQueryData(['albums', 'home-newest'])).toEqual([]);
  expect(app.useApp.getState().booting).toBe(false);
  expect(mocks.unlisten).toHaveBeenCalledTimes(1);
});
it('never reports Ready while authentication is pending or after a failed connection', async () => {
  const pending = deferred<Snapshot>();
  mocks.bootstrap.mockReturnValue(pending.promise);
  const running = startup.startDesktopStartup();
  await waitFor(() => expect(mocks.bootstrap).toHaveBeenCalledTimes(1));
  expect(startup.useStartup.getState()).toMatchObject({ phase: 'connecting', complete: false });
  expect(app.useApp.getState().booting).toBe(true);
  const failed = snapshot(false);
  failed.restoreError = 'Server request timed out.';
  pending.resolve(failed);
  await running;
  expect(startup.useStartup.getState()).toMatchObject({
    phase: 'connection-unavailable',
    complete: true,
  });
  expect(app.useApp.getState().snapshot?.connected).toBe(false);
  expect(app.useApp.getState().booting).toBe(false);
  expect(mocks.albums).not.toHaveBeenCalled();
});
it('handles a first launch without claiming a server connection', async () => {
  const first = snapshot(false);
  first.server = null;
  mocks.bootstrap.mockResolvedValue(first);
  await startup.startDesktopStartup();
  expect(startup.useStartup.getState().phase).toBe('no-server');
  expect(mocks.favorites).not.toHaveBeenCalled();
});
it('uses real native retry events and removes their listener afterward', async () => {
  const pending = deferred<Snapshot>();
  mocks.bootstrap.mockReturnValue(pending.promise);
  const running = startup.startDesktopStartup();
  await waitFor(() => expect(mocks.bootstrap).toHaveBeenCalled());
  const callback = mocks.listen.mock.calls[0][1];
  callback({ payload: { stage: 'reconnecting', attempt: 2 } });
  expect(startup.useStartup.getState().phase).toBe('reconnecting');
  callback({ payload: { stage: 'connecting', attempt: 2 } });
  expect(startup.useStartup.getState().phase).toBe('connecting');
  pending.resolve(snapshot());
  await running;
  expect(mocks.unlisten).toHaveBeenCalledTimes(1);
  callback({ payload: { stage: 'connecting', attempt: 2 } });
  expect(startup.useStartup.getState().phase).toBe('ready');
});
it('retains available cache and continues with an honest warning when one library operation fails', async () => {
  const cached = { album: [{ id: 'cached-album', name: 'Saved album' }], artist: [], song: [] };
  api.queryClient.setQueryData(['favorites'], cached);
  mocks.albums.mockRejectedValue(Error('Server unavailable.'));
  await startup.startDesktopStartup();
  expect(startup.useStartup.getState()).toMatchObject({
    phase: 'library-unavailable',
    complete: true,
  });
  expect(api.queryClient.getQueryData(['favorites'])).toEqual(cached);
  expect(app.useApp.getState().snapshot?.connected).toBe(true);
  expect(app.useApp.getState().booting).toBe(false);
});
it('provides an actionable critical error and allows a successful explicit retry', async () => {
  mocks.bootstrap.mockRejectedValueOnce(Error('Cannot read application settings.'));
  await startup.startDesktopStartup();
  expect(startup.useStartup.getState()).toMatchObject({ phase: 'error', complete: false });
  await startup.retryDesktopStartup();
  expect(startup.useStartup.getState().phase).toBe('ready');
  expect(mocks.initialize).toHaveBeenCalledTimes(1);
});
it('bounds a stalled IPC operation and ignores its late result', async () => {
  vi.useFakeTimers();
  const pending = deferred<Snapshot>();
  mocks.bootstrap.mockReturnValue(pending.promise);
  const running = startup.startDesktopStartup();
  await vi.advanceTimersByTimeAsync(16001);
  await running;
  expect(startup.useStartup.getState().phase).toBe('error');
  expect(startup.useStartup.getState().detail).toContain('timed out');
  pending.resolve(snapshot());
  await Promise.resolve();
  expect(startup.useStartup.getState().phase).toBe('error');
  expect(app.useApp.getState().snapshot?.connected).not.toBe(true);
  expect(mocks.unlisten).toHaveBeenCalledTimes(1);
});
it('does not block initialization on an unavailable optional status event channel', async () => {
  mocks.listen.mockRejectedValue(Error('Events unavailable.'));
  await startup.startDesktopStartup();
  expect(startup.useStartup.getState().phase).toBe('ready');
});

function shell() {
  const html = readFileSync('index.html', 'utf8');
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML =
    parsed.getElementById('startup-screen')!.outerHTML + '<div id="root"></div>';
  document.documentElement.classList.add('rubix-starting');
  return document.getElementById('startup-screen')!;
}
it('keeps the original entrance mounted until the actual animations finish, then fades into the app', async () => {
  vi.useFakeTimers();
  const element = shell();
  const originalLogo = document.getElementById('startup-logo');
  const entrance = deferred<Animation>();
  element.getAnimations = () => [
    {
      finished: entrance.promise,
      effect: { getTiming: () => ({ iterations: 1 }) },
    } as unknown as Animation,
  ];
  const { StartupScreen } = await import('../src/startup/StartupScreen');
  const view = render(
    <StrictMode>
      <StartupScreen />
    </StrictMode>,
  );
  act(() => startup.useStartup.setState({ phase: 'ready', complete: true }));
  view.rerender(
    <StrictMode>
      <StartupScreen />
    </StrictMode>,
  );
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(document.getElementById('startup-logo')).toBe(originalLogo);
  expect(element.dataset.exiting).not.toBe('true');
  await act(async () => {
    entrance.resolve({} as Animation);
    await Promise.resolve();
  });
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(element.dataset.exiting).toBe('true');
  expect(document.getElementById('root')?.inert).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(401));
  expect(document.getElementById('startup-screen')).toBeNull();
});
it('exposes Retry startup for critical failures and never substitutes Ready', async () => {
  shell();
  const { StartupScreen } = await import('../src/startup/StartupScreen');
  startup.useStartup.setState({ phase: 'error', complete: false, detail: 'Cannot read settings.' });
  render(<StartupScreen />);
  expect(screen.getByRole('button', { name: 'Retry startup' })).toBeTruthy();
  expect(screen.queryByText('Ready')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry startup' }));
  await waitFor(() => expect(startup.useStartup.getState().phase).toBe('ready'));
});
it('does not impose the normal entrance duration when reduced motion disables the CSS animations', async () => {
  vi.useFakeTimers();
  const element = shell();
  element.getAnimations = () => [];
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { StartupScreen } = await import('../src/startup/StartupScreen');
  startup.useStartup.setState({ phase: 'ready', complete: true });
  render(<StartupScreen />);
  await act(async () => {
    await Promise.resolve();
  });
  await act(() => vi.advanceTimersByTimeAsync(10));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(document.getElementById('startup-screen')).toBeNull();
});

it('renders the real main view and enables Ctrl+K as soon as the exit fade releases interaction', async () => {
  const element = shell(),
    entrance = deferred<Animation>();
  element.getAnimations = () => [
    {
      finished: entrance.promise,
      effect: { getTiming: () => ({ iterations: 1 }) },
    } as unknown as Animation,
    {
      finished: new Promise<Animation>(() => {}),
      effect: { getTiming: () => ({ iterations: Infinity }) },
    } as unknown as Animation,
  ];
  const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
  onTestFinished(() => {
    if (scrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', scrollTo);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  });
  const { default: App } = await import('../src/App');
  render(
    <StrictMode>
      <QueryClientProvider client={api.queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
    { container: document.getElementById('root')! },
  );
  await waitFor(() => expect(startup.useStartup.getState().phase).toBe('ready'));
  expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy();
  expect(document.getElementById('root')?.inert).toBe(true);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  expect(app.useApp.getState().route.page).toBe('home');
  await act(async () => {
    entrance.resolve({} as Animation);
  });
  await waitFor(() => expect(element.dataset.exiting).toBe('true'));
  expect(document.getElementById('startup-screen')).toBe(element);
  expect(document.getElementById('root')?.inert).toBe(false);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  expect(app.useApp.getState().route.page).toBe('search');
  expect(screen.getByRole('textbox', { name: 'Search music' })).toBeTruthy();
  fireEvent.transitionEnd(element, { propertyName: 'opacity' });
  await waitFor(() => expect(document.getElementById('startup-screen')).toBeNull());
  expect(mocks.bootstrap).toHaveBeenCalledTimes(1);
  expect(mocks.initialize).toHaveBeenCalledTimes(1);
});
