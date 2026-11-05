// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useApp } from '../src/stores/app';
import { usePlayback } from '../src/stores/playback';
import { webDefaults } from '../src/platforms/web/preferences';
import type { ComponentType } from 'react';
const prefs = webDefaults();
vi.mock('../src/services/navidrome/api', async (original) => {
  const real = await original<typeof import('../src/services/navidrome/api')>();
  return {
    ...real,
    connection: {
      ...real.connection,
      bootstrap: vi.fn(async () => ({
        connected: true,
        server: { url: 'Rubix Web', username: 'listener' },
        preferences: prefs,
        mediaBaseUrl: '/api',
        version: '0.3.0',
        restoreError: null,
      })),
      savePreferences: vi.fn(async () => {}),
    },
    library: {
      ...real.library,
      albums: vi.fn(async () => []),
      favorites: vi.fn(async () => ({ song: [], album: [], artist: [] })),
      search: vi.fn(async () => ({ song: [], album: [], artist: [] })),
      scrobble: vi.fn(async () => {}),
    },
  };
});
let MobileApp: ComponentType;
beforeAll(async () => {
  vi.stubEnv('VITE_PLATFORM', 'web');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollTo = () => {};
  HTMLMediaElement.prototype.load = () => {};
  HTMLMediaElement.prototype.pause = function () {
    this.dispatchEvent(new Event('pause'));
  };
  HTMLMediaElement.prototype.play = async function () {
    this.dispatchEvent(new Event('playing'));
  };
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
  MobileApp = (await import('../src/mobile/MobileApp')).default;
});
afterEach(() => {
  cleanup();
  useApp.setState({
    expanded: false,
    audioPanel: false,
    queueOpen: false,
    route: { page: 'home' },
    booting: true,
  });
  usePlayback.setState({ queue: [], index: -1, status: 'idle' });
});
function app() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MobileApp />
    </QueryClientProvider>,
  );
}
it('renders touch navigation and every settings category without remounting playback', async () => {
  app();
  await screen.findByRole('navigation', { name: 'Main navigation' });
  fireEvent.click(screen.getByRole('button', { name: 'Library' }));
  expect(screen.getByRole('button', { name: 'Downloaded' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  for (const category of ['Playback', 'Storage', 'Connection', 'Library', 'Appearance']) {
    fireEvent.click(screen.getByRole('tab', { name: category }));
    expect(screen.getByRole('tab', { name: category }).getAttribute('aria-selected')).toBe('true');
  }
  expect(screen.getByLabelText('Active theme')).toBeTruthy();
});
it('opens Now Playing with shared controls and preserves the selected track across views', async () => {
  app();
  await screen.findByRole('navigation', { name: 'Main navigation' });
  usePlayback.setState({
    queue: [
      { key: 'selected', track: { id: 's', title: 'Test selected track', artist: 'Test artist' } },
    ],
    index: 0,
    status: 'paused',
  });
  await screen.findByRole('button', { name: 'Open Now Playing' });
  fireEvent.click(screen.getByRole('button', { name: 'Open Now Playing' }));
  expect(screen.getByRole('dialog', { name: 'Now Playing' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next track' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Speed & Pitch/ }));
  await screen.findByRole('dialog', { name: 'Audio' });
  expect(screen.getByLabelText('Playback speed')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close audio panel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close Now Playing' }));
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(usePlayback.getState().queue[0].track.id).toBe('s'));
  expect(screen.getByLabelText('Search music')).toBeTruthy();
});
it('dismisses Search on the keyboard submit key while retaining the query and results', async () => {
  app();
  await screen.findByRole('navigation', { name: 'Main navigation' });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  const input = screen.getByLabelText('Search music') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'kept search' } });
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(document.activeElement).not.toBe(input);
  expect(input.value).toBe('kept search');
  await screen.findByText('No results');
});
