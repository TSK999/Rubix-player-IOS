// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { iosBridge, iosBootstrap, iosPlayback } from './ios-fixtures';
import type { RubixShellBridge } from '../src/platforms/ios/contracts';
const mocks = vi.hoisted(() => ({
  bridge: {} as RubixShellBridge,
  player: {} as Record<string, unknown>,
  Tracks: ((
    _props: import('react').ComponentProps<
      typeof import('../src/mobile/MobileTracks').MobileTracks
    >,
  ) => <></>) as typeof import('../src/mobile/MobileTracks').MobileTracks,
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    convertFileSrc: (v: string) => 'capacitor://rubix.local/_capacitor_file_' + v.slice(7),
  },
  registerPlugin: () => mocks.bridge,
}));
vi.mock('../src/services/playback/engine', () => ({
  player: new Proxy({}, { get: (_target, key) => Reflect.get(mocks.player, key) }),
}));
vi.mock('../src/mobile/MobileTracks', () => ({
  MobileTracks: (
    props: import('react').ComponentProps<typeof import('../src/mobile/MobileTracks').MobileTracks>,
  ) => <mocks.Tracks {...props} />,
}));
let IOSApp: typeof import('../src/platforms/ios/IOSApp').default;
let client: QueryClient;
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_PLATFORM', 'ios');
  mocks.bridge = iosBridge();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  HTMLElement.prototype.scrollTo = vi.fn();
  mocks.player = (await import('../src/platforms/ios/player')).player;
  mocks.Tracks = (await import('../src/platforms/ios/NativeTracks')).MobileTracks;
  client = (await import('../src/services/navidrome/api')).queryClient;
  IOSApp = (await import('../src/platforms/ios/IOSApp')).default;
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function launch() {
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <IOSApp />
      </QueryClientProvider>
    </StrictMode>,
  );
}
it('opens disconnected, reuses navigation/themes and native build info without fake playback', async () => {
  launch();
  await screen.findByRole('heading', { name: 'Connection' });
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
  expect(screen.getByRole('heading', { name: /^Search$/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Settings$/ }));
  expect(screen.getByRole('textbox', { name: 'Rubix server address' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Themes' })).toBeTruthy();
  expect(screen.getByText('42')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /play|pause/i })).toBeNull();
  expect(mocks.bridge.bootstrap).toHaveBeenCalledTimes(1);
});
it('removes all late native listener registrations across Strict Mode and unmount', async () => {
  const pending: ((value: { remove: () => Promise<void> }) => void)[] = [];
  vi.mocked(mocks.bridge.addListener).mockImplementation(
    () => new Promise((resolve) => pending.push(resolve)),
  );
  const mounted = launch();
  await waitFor(() => expect(pending).toHaveLength(8));
  mounted.unmount();
  const removes = pending.map(() => vi.fn().mockResolvedValue(undefined));
  await act(async () => pending.forEach((resolve, i) => resolve({ remove: removes[i] })));
  for (const remove of removes) expect(remove).toHaveBeenCalledTimes(1);
});
it('uses the existing Home album action to send a native queue and displays real progress', async () => {
  const session = {
      sequence: 2,
      status: 'authenticated' as const,
      username: 'listener',
      namespace: 'a'.repeat(64),
    },
    track = { id: 'track-one', title: 'Native track', duration: 8 };
  vi.mocked(mocks.bridge.bootstrap).mockResolvedValue({
    ...iosBootstrap(),
    endpoint: 'https://music.example.ts.net:8443',
  });
  vi.mocked(mocks.bridge.restoreSession).mockResolvedValue({ session, playback: iosPlayback() });
  vi.mocked(mocks.bridge.sessionState).mockResolvedValue(session);
  vi.mocked(mocks.bridge.metadata).mockImplementation(async ({ endpoint }) => ({
    json: JSON.stringify(
      endpoint === 'getAlbum'
        ? { album: { id: 'album-one', name: 'Example album', song: [track] } }
        : { albumList2: { album: [{ id: 'album-one', name: 'Example album' }] } },
    ),
  }));
  vi.mocked(mocks.bridge.playback).mockResolvedValue(
    iosPlayback({
      sequence: 10,
      queue: [{ key: 'entry-one', track }],
      index: 0,
      status: 'loading',
      downloadBytes: 500,
      downloadTotal: 1000,
    }),
  );
  launch();
  const region = await screen.findByRole('region', { name: 'Recently added' });
  fireEvent.click(within(region).getByRole('button', { name: 'Play Example album' }));
  await waitFor(() =>
    expect(mocks.bridge.playback).toHaveBeenCalledWith({
      command: 'loadQueue',
      tracks: [track],
      index: 0,
      quality: 'original',
    }),
  );
  expect(await screen.findByText(/Downloading track before playback.*50%/)).toBeTruthy();
  expect((await import('../src/stores/playback')).usePlayback.getState().status).toBe('loading');
});
