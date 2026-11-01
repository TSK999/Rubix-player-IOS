// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { usePlayback } from '../src/stores/playback';
import { useApp } from '../src/stores/app';
import { LyricsPanel } from '../src/platforms/desktop/LyricsPanel';
const mock = vi.hoisted(() => ({ lyrics: vi.fn(), seek: vi.fn(), configure: vi.fn() }));
vi.mock('../src/services/playback/engine', () => ({ player: { seek: mock.seek } }));
vi.mock('../src/services/navidrome/api', async (original) => ({
  ...(await original<typeof import('../src/services/navidrome/api')>()),
  native: (command: string, args: any) =>
    command === 'lyrics_get' ? mock.lyrics(args) : mock.configure(args),
}));
const track = { id: 'one', title: 'One', artist: 'Artist', album: 'Album', duration: 30 };
let client: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  Element.prototype.scrollTo = vi.fn();
  useApp.setState({
    windowVisible: true,
    snapshot: { server: { url: 'https://test/', username: 'one' } } as any,
  });
  usePlayback.setState({
    queue: [{ key: 'q', track }],
    index: 0,
    time: 1,
    duration: 30,
    status: 'playing',
  });
  mock.lyrics.mockResolvedValue({
    recordingKey: 'a'.repeat(32),
    state: 'synchronized',
    lines: [
      { time: 0, text: 'First line' },
      { time: 4, text: 'Second line' },
      { time: 8, text: '' },
    ],
    plain: '',
    offset: 0,
    cacheState: 'cached',
  });
  mock.configure.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});
function panel() {
  return render(
    <QueryClientProvider client={client}>
      <LyricsPanel />
    </QueryClientProvider>,
  );
}
it('highlights from playback state, seeks through the existing player and does not run another clock', async () => {
  panel();
  const first = await screen.findByRole('button', { name: 'Seek to 0.00 seconds: First line' });
  const second = screen.getByRole('button', { name: 'Seek to 4.00 seconds: Second line' });
  expect(first.getAttribute('aria-current')).toBe('true');
  fireEvent.click(second);
  expect(mock.seek).toHaveBeenCalledWith(4);
  act(() => usePlayback.setState({ time: 5, status: 'paused' }));
  expect(second.getAttribute('aria-current')).toBe('true');
  act(() => usePlayback.setState({ time: 1 }));
  expect(first.getAttribute('aria-current')).toBe('true');
  act(() => usePlayback.setState({ time: 0, status: 'stopped' }));
  expect(first.hasAttribute('aria-current')).toBe(false);
});
it('pauses automatic scrolling after user input and offers an explicit resume', async () => {
  panel();
  await screen.findByText('First line');
  fireEvent.wheel(screen.getByLabelText('Synchronized lyrics'));
  expect(screen.getByRole('button', { name: 'Resume auto-scroll' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Resume auto-scroll' }));
  expect(screen.queryByRole('button', { name: 'Resume auto-scroll' })).toBeNull();
});
it('persists the offset for the actual recording and applies it to seek targets', async () => {
  panel();
  await screen.findByText('First line');
  fireEvent.change(screen.getByLabelText('Lyrics timing offset'), { target: { value: '1.2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Seek to 4.00 seconds: Second line' }));
  expect(mock.seek).toHaveBeenCalledWith(5.2);
  fireEvent.click(screen.getByRole('button', { name: 'Save offset' }));
  await waitFor(() =>
    expect(mock.configure).toHaveBeenCalledWith({ recordingKey: 'a'.repeat(32), offset: 1.2 }),
  );
});
it('does not paint a delayed result over a new recording', async () => {
  let resolve!: (v: unknown) => void;
  mock.lyrics.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  panel();
  await waitFor(() => expect(mock.lyrics).toHaveBeenCalled());
  mock.lyrics.mockResolvedValue({
    recordingKey: 'b'.repeat(32),
    state: 'unavailable',
    lines: [],
    plain: '',
    offset: 0,
  });
  act(() =>
    usePlayback.setState({
      queue: [{ key: 'q2', track: { ...track, id: 'two', title: 'Two' } }],
      time: 0,
    }),
  );
  await screen.findByText('Lyrics are not available for this recording.');
  await act(async () =>
    resolve({ state: 'synchronized', lines: [{ time: 0, text: 'Obsolete line' }], offset: 0 }),
  );
  expect(screen.queryByText('Obsolete line')).toBeNull();
});
it('renders truthful missing, instrumental and plain lyrics states', async () => {
  mock.lyrics.mockResolvedValueOnce({ state: 'instrumental', lines: [], plain: '', offset: 0 });
  const view = panel();
  await screen.findByText('Instrumental recording');
  view.unmount();
  client.clear();
  mock.lyrics.mockResolvedValueOnce({
    state: 'plain',
    lines: [],
    plain: 'Untimed original test text',
    offset: 0,
  });
  panel();
  await screen.findByText('Untimed original test text');
  expect(screen.queryByLabelText('Synchronized lyrics')).toBeNull();
});
