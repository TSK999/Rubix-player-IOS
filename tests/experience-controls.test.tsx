// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { ThemeSettings } from '../src/components/settings/ThemeSettings';
import { PlayerSettings, BackgroundSettings } from '../src/components/settings/PlayerSettings';
import { AdvancedSettings } from '../src/components/settings/AdvancedSettings';
import { DiscordSettings } from '../src/components/settings/DiscordSettings';
import { FullscreenPlayer } from '../src/components/fullscreen/FullscreenPlayer';
import { useApp } from '../src/stores/app';
import { usePlayback } from '../src/stores/playback';
import { connection, native } from '../src/services/navidrome/api';
import { defaultAudioPreferences } from '../src/types/audio';
import { defaultExperience } from '../src/types/experience';
import type { Snapshot } from '../src/types/app';
vi.mock('../src/services/playback/engine', () => ({
  player: { setVolume: vi.fn(), prepareNext: vi.fn(), speedSupported: () => true },
}));
vi.mock('../src/components/audio/Visualizer', () => ({
  Visualizer: () => <canvas aria-label="Test visualizer" />,
}));
vi.mock('../src/components/fullscreen/BackgroundView', () => ({
  BackgroundView: () => <div aria-label="Background preview" />,
}));
vi.mock('../src/services/navidrome/api', async (original) => {
  const api = await original<typeof import('../src/services/navidrome/api')>();
  return { ...api, native: vi.fn(), connection: { ...api.connection, savePreferences: vi.fn() } };
});
let queries: QueryClient;
const snapshot = (): Snapshot => ({
  connected: true,
  server: { url: 'https://private.example/', username: 'listener' },
  version: '0.3.0',
  restoreError: null,
  mediaBaseUrl: 'http://127.0.0.1:1234/cap',
  preferences: {
    volume: 0.5,
    streamQuality: 'original',
    compact: false,
    interfaceScale: 1,
    minimizeToTray: false,
    sidebarCollapsed: false,
    preloadNext: true,
    audio: defaultAudioPreferences(),
    experience: defaultExperience(),
  },
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(connection.savePreferences).mockResolvedValue();
  vi.mocked(native).mockImplementation(async (command, args) =>
    command === 'window_fullscreen'
      ? args?.enabled
      : command === 'discord_status'
        ? { state: 'off', detail: 'Off' }
        : null,
  );
  useApp.setState({
    snapshot: snapshot(),
    toast: null,
    themePreview: null,
    fullscreen: false,
    queueOpen: false,
    audioPanel: false,
  });
  usePlayback.setState({ queue: [], index: -1, status: 'idle' });
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  queries.clear();
});
const mount = (element: React.ReactNode) =>
  render(<QueryClientProvider client={queries}>{element}</QueryClientProvider>);
it('previews and saves a real custom theme and exports structured JSON', async () => {
  mount(<ThemeSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Create theme' }));
  fireEvent.change(screen.getByLabelText('Theme name'), { target: { value: 'Desk' } });
  fireEvent.change(screen.getByLabelText('Theme accent'), { target: { value: '#e4ad65' } });
  expect(document.documentElement.style.getPropertyValue('--rubix-accent')).toBe('#e4ad65');
  fireEvent.click(screen.getByRole('button', { name: 'Save theme' }));
  await waitFor(() =>
    expect(useApp.getState().snapshot?.preferences.experience.appearance.themes[0].name).toBe(
      'Desk',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));
  await waitFor(() =>
    expect(native).toHaveBeenCalledWith(
      'export_json',
      expect.objectContaining({
        kind: 'theme',
        data: expect.objectContaining({ schema: 'rubix.theme.v1' }),
      }),
    ),
  );
});
it('saved fullscreen presets restore layout and visualizer settings without changing EQ or speed', async () => {
  mount(<PlayerSettings />);
  fireEvent.change(screen.getByLabelText('Artwork size'), { target: { value: '310' } });
  fireEvent.pointerUp(screen.getByLabelText('Artwork size'));
  fireEvent.change(screen.getByLabelText('Fullscreen preset name'), {
    target: { value: 'Desk layout' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Save preset' }).closest('form')!);
  await waitFor(() =>
    expect(useApp.getState().snapshot?.preferences.experience.fullscreen.presets).toHaveLength(1),
  );
  const saved = useApp.getState().snapshot!.preferences.experience.fullscreen.presets[0];
  fireEvent.change(screen.getByLabelText('Artwork size'), { target: { value: '500' } });
  useApp.getState().previewAudio({ speed: 0.8, eqEnabled: true, visualizerMode: 'waveform' });
  fireEvent.change(screen.getByLabelText('Fullscreen layout preset'), {
    target: { value: saved.id },
  });
  await waitFor(() =>
    expect(useApp.getState().snapshot?.preferences.experience.fullscreen.layout.artworkSize).toBe(
      310,
    ),
  );
  expect(useApp.getState().snapshot?.preferences.audio.speed).toBe(0.8);
  expect(useApp.getState().snapshot?.preferences.audio.eqEnabled).toBe(true);
  expect(useApp.getState().snapshot?.preferences.audio.visualizerMode).toBe('spectrum');
});
it('imports managed GIF references and applies live background adjustments', async () => {
  vi.mocked(native).mockResolvedValue({
    id: '0123456789abcdef0123456789abcdef.gif',
    animated: true,
  });
  mount(<BackgroundSettings />);
  fireEvent.change(screen.getByLabelText('Background mode'), { target: { value: 'animated' } });
  fireEvent.click(screen.getByRole('button', { name: 'Import PNG / JPG / GIF' }));
  await waitFor(() =>
    expect(
      useApp.getState().snapshot?.preferences.experience.fullscreen.layout.background.asset,
    ).toContain('.gif'),
  );
  fireEvent.change(screen.getByLabelText('Background blur'), { target: { value: '18' } });
  expect(useApp.getState().snapshot?.preferences.experience.fullscreen.layout.background.blur).toBe(
    18,
  );
  fireEvent.click(screen.getByLabelText('Pause animated background'));
  expect(
    useApp.getState().snapshot?.preferences.experience.fullscreen.layout.background.paused,
  ).toBe(true);
});
it('requires a Discord application ID and leaves playback independent', async () => {
  mount(<DiscordSettings />);
  fireEvent.click(screen.getByRole('switch', { name: 'Discord Rich Presence' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('application ID'));
  expect(useApp.getState().snapshot?.preferences.experience.discord.enabled).toBe(false);
  fireEvent.change(screen.getByLabelText('Discord application ID'), {
    target: { value: '123456789012345678' },
  });
  fireEvent.click(screen.getByRole('switch', { name: 'Discord Rich Presence' }));
  await waitFor(() =>
    expect(useApp.getState().snapshot?.preferences.experience.discord.enabled).toBe(true),
  );
  expect(usePlayback.getState().status).toBe('idle');
});
it('resetting preferences preserves server identity and the current queue', async () => {
  const queue = [{ key: '1', track: { id: 'song', title: 'Song' } }];
  usePlayback.setState({ queue, index: 0, status: 'playing' });
  mount(<AdvancedSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Reset preferences' }));
  await waitFor(() => expect(connection.savePreferences).toHaveBeenCalled());
  expect(useApp.getState().snapshot?.server).toEqual({
    url: 'https://private.example/',
    username: 'listener',
  });
  expect(usePlayback.getState().queue).toEqual(queue);
  expect(usePlayback.getState().status).toBe('playing');
});
it('exits native fullscreen without replacing the playing track or engine', async () => {
  useApp.setState({ fullscreen: true });
  const track = { id: 'song', title: 'Current song', artist: 'Artist', album: 'Album' };
  usePlayback.setState({ queue: [{ key: '1', track }], index: 0, status: 'playing' });
  mount(<FullscreenPlayer />);
  fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
  await waitFor(() => expect(native).toHaveBeenCalledWith('window_fullscreen', { enabled: false }));
  expect(usePlayback.getState().status).toBe('playing');
  expect(usePlayback.getState().queue[0].track).toEqual(track);
});

it('migrates legacy Amber visualization to Theme Accent without changing the saved connection or EQ', () => {
  const old = snapshot();
  old.preferences.audio.colorMode = 'amber';
  old.preferences.audio.gains[3] = 4.5;
  useApp.getState().applySnapshot(old);
  expect(useApp.getState().snapshot?.preferences.audio.colorMode).toBe('theme');
  expect(useApp.getState().snapshot?.preferences.audio.gains[3]).toBe(4.5);
  expect(useApp.getState().snapshot?.server).toEqual(old.server);
});
