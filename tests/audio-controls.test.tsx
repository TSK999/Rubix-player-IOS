// @vitest-environment jsdom
import { defaultExperience } from '../src/types/experience';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Equalizer, VisualizerControls } from '../src/components/audio/AudioPanel';
import { MetadataEditor } from '../src/components/MetadataEditor';
import { useApp } from '../src/stores/app';
import { useDialogs } from '../src/stores/dialogs';
import { connection, library } from '../src/services/navidrome/api';
import { defaultAudioPreferences } from '../src/types/audio';
import type { Snapshot } from '../src/types/app';

vi.mock('../src/services/playback/engine', () => ({ player: { enableAudioProcessing: vi.fn() } }));
vi.mock('../src/services/playback/audioGraph', () => ({
  audioGraph: { status: 'ready', response: () => null },
}));
vi.mock('../src/services/navidrome/api', async (original) => {
  const api = await original<typeof import('../src/services/navidrome/api')>();
  return {
    ...api,
    connection: { ...api.connection, savePreferences: vi.fn() },
    library: { ...api.library, song: vi.fn(), exportMetadata: vi.fn() },
  };
});
const snapshot = (): Snapshot => ({
  connected: true,
  server: { url: 'http://localhost:4533/', username: 'tester' },
  mediaBaseUrl: 'http://127.0.0.1:1234/cap',
  version: '0.3.0',
  restoreError: null,
  preferences: {
    audio: defaultAudioPreferences(),
    experience: defaultExperience(),
    volume: 0.5,
    streamQuality: 'original',
    compact: false,
    interfaceScale: 1,
    minimizeToTray: false,
    sidebarCollapsed: false,
    preloadNext: true,
  },
});
const track = {
  id: 'song-1',
  title: 'Existing title',
  artist: 'Existing artist',
  album: 'Existing album',
  albumArtist: 'Album artist',
  genre: '',
  year: 2024,
  track: 3,
  discNumber: 1,
  path: 'Artist/Album/03.flac',
};
let queries: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(connection.savePreferences).mockResolvedValue();
  vi.mocked(library.song).mockResolvedValue(track);
  useApp.setState({ snapshot: snapshot(), toast: null });
  useDialogs.setState({ metadataTrack: null });
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  queries.clear();
  vi.unstubAllGlobals();
});

it('persists preset choices, live slider values, bypass, and custom presets', async () => {
  render(<Equalizer />);
  fireEvent.click(screen.getByRole('switch', { name: 'Equalizer enabled' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Equalizer preset' }), {
    target: { value: 'bass' },
  });
  expect(useApp.getState().snapshot?.preferences.audio.preamp).toBe(-8);
  // Production ranges update the live graph store immediately, then persist on commit.
  const band = screen.getByRole('slider', { name: 'EQ 1000 Hz' });
  fireEvent.change(band, { target: { value: '4.5' } });
  expect(useApp.getState().snapshot?.preferences.audio.gains[5]).toBe(4.5);
  fireEvent.keyUp(band, { key: 'ArrowUp' });
  fireEvent.change(screen.getByLabelText('Custom preset name'), {
    target: { value: 'My listening EQ' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Save preset' }).closest('form')!);
  await waitFor(() => expect(connection.savePreferences).toHaveBeenCalled());
  const saved = useApp.getState().snapshot!.preferences.audio;
  expect(saved.eqEnabled).toBe(true);
  expect(saved.customPresets[0]).toMatchObject({
    name: 'My listening EQ',
    gains: saved.gains,
    preamp: saved.preamp,
  });
  fireEvent.click(screen.getByRole('switch', { name: 'Equalizer enabled' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset to flat' }));
  await waitFor(() =>
    expect(vi.mocked(connection.savePreferences).mock.lastCall?.[0].audio).toMatchObject({
      eqEnabled: false,
      gains: Array(10).fill(0),
      preamp: 0,
    }),
  );
});

it('saves actual visualizer modes, color choices, and the settings toggle', async () => {
  render(<VisualizerControls showCanvas={false} />);
  expect((screen.getByLabelText('Visualizer color mode') as HTMLSelectElement).value).toBe(
    'artwork',
  );
  fireEvent.change(screen.getByLabelText('Visualizer mode'), { target: { value: 'waveform' } });
  fireEvent.change(screen.getByLabelText('Visualizer color mode'), { target: { value: 'custom' } });
  fireEvent.change(screen.getByLabelText('Visualizer custom color'), {
    target: { value: '#88ccdd' },
  });
  fireEvent.click(screen.getByRole('switch', { name: 'Visualizer enabled' }));
  await waitFor(() =>
    expect(vi.mocked(connection.savePreferences).mock.lastCall?.[0].audio).toMatchObject({
      visualizerMode: 'waveform',
      colorMode: 'custom',
      customColor: '#88ccdd',
      visualizerEnabled: false,
    }),
  );
});

it('prefills real metadata, identifies missing values, and exports a draft without changing the track', async () => {
  vi.mocked(library.exportMetadata).mockResolvedValue(true);
  useDialogs.getState().openMetadata(track);
  render(
    <QueryClientProvider client={queries}>
      <MetadataEditor />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect((screen.getByLabelText('Album Artist') as HTMLInputElement).value).toBe('Album artist'),
  );
  expect(screen.getAllByText('Missing')).toHaveLength(2); // Genre and artwork.
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Existing title');
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Proposed title' } });
  const exportButton = screen.getByRole('button', { name: 'Export metadata draft' });
  await waitFor(() => expect((exportButton as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(exportButton);
  await waitFor(() =>
    expect(library.exportMetadata).toHaveBeenCalledWith(
      expect.objectContaining({
        trackId: 'song-1',
        serverPath: track.path,
        original: expect.objectContaining({ title: 'Existing title' }),
        draft: expect.objectContaining({ title: 'Proposed title' }),
        artwork: null,
      }),
    ),
  );
  expect(track.title).toBe('Existing title');
  expect(queries.getQueryData(['song', 'song-1'])).toEqual(track);
  expect(useApp.getState().toast?.message).toContain('Original audio files were not changed');
});

it('shows native export failures and keeps the unsaved draft open', async () => {
  vi.mocked(library.exportMetadata).mockRejectedValue(
    new Error('Cannot create the metadata export.'),
  );
  useDialogs.getState().openMetadata(track);
  render(
    <QueryClientProvider client={queries}>
      <MetadataEditor />
    </QueryClientProvider>,
  );
  const button = screen.getByRole('button', { name: 'Export metadata draft' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Keep this draft' } });
  fireEvent.click(button);
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('Cannot create the metadata export.'),
  );
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Keep this draft');
  expect(useDialogs.getState().metadataTrack?.id).toBe('song-1');
});

it('keeps proposed metadata and reports artwork decoding failure before native export', async () => {
  const coveredTrack = { ...track, coverArt: 'cover-1' };
  vi.mocked(library.song).mockResolvedValue(coveredTrack);
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue({
        ok: true,
        blob: async () => new Blob(['unsupported artwork'], { type: 'image/svg+xml' }),
      }),
  );
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockRejectedValue(new Error('Cannot decode artwork.')),
  );
  useDialogs.getState().openMetadata(coveredTrack);
  render(
    <QueryClientProvider client={queries}>
      <MetadataEditor />
    </QueryClientProvider>,
  );
  const button = screen.getByRole('button', { name: 'Export metadata draft' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Proposed title' } });
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Cannot decode artwork.'));
  expect(library.exportMetadata).not.toHaveBeenCalled();
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Proposed title');
  expect(useDialogs.getState().metadataTrack?.id).toBe('song-1');
  expect(queries.getQueryData(['song', 'song-1'])).toEqual(coveredTrack);
  expect(coveredTrack.title).toBe('Existing title');
  expect(useApp.getState().toast).toBeNull();
});
