import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { startDiscordSync } from './discord';
import { useApp } from '../stores/app';
import { usePlayback } from '../stores/playback';
import { native } from './navidrome/api';
import { defaultExperience } from '../types/experience';
import { defaultAudioPreferences } from '../types/audio';
vi.mock('./navidrome/api', async (original) => ({
  ...(await original<typeof import('./navidrome/api')>()),
  native: vi.fn(async () => undefined),
}));
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const experience = defaultExperience();
  experience.discord = { enabled: true, applicationId: '123456789012345678', iconAsset: '' };
  useApp.setState({
    snapshot: {
      server: { url: 'https://private.example/', username: 'private-user' },
      connected: true,
      mediaBaseUrl: 'http://127.0.0.1/private-capability',
      version: '0.3.0',
      restoreError: null,
      preferences: {
        volume: 0.5,
        streamQuality: 'original',
        compact: false,
        interfaceScale: 1,
        minimizeToTray: false,
        sidebarCollapsed: false,
        preloadNext: true,
        audio: defaultAudioPreferences(),
        experience,
      },
    },
  });
  usePlayback.setState({
    queue: [
      {
        key: 'q',
        track: {
          id: 'internal-song-id',
          title: 'Song',
          artist: 'Artist',
          album: 'Album',
          path: 'C:\\Private\\song.flac',
          coverArt: 'private-artwork-id',
        },
      },
    ],
    index: 0,
    status: 'playing',
    time: 10,
    duration: 100,
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
it('sends only whitelisted actual metadata and does not resend normal clock ticks', async () => {
  const stop = startDiscordSync();
  await vi.advanceTimersByTimeAsync(250);
  const call = vi.mocked(native).mock.calls.at(-1)!;
  expect(call[0]).toBe('update_presence');
  expect(call[1]).toEqual({
    presence: {
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
      status: 'playing',
      playing: true,
      position: 10,
      duration: 100,
      speed: 1,
    },
  });
  expect(JSON.stringify(call)).not.toContain('private');
  const count = vi.mocked(native).mock.calls.length;
  usePlayback.setState({ time: 10.2 });
  await vi.advanceTimersByTimeAsync(250);
  expect(vi.mocked(native).mock.calls.length).toBe(count);
  stop();
});
it('publishes pause, clears on stop and disable, and resumes with real speed timing', async () => {
  const stop = startDiscordSync();
  await vi.advanceTimersByTimeAsync(250);
  usePlayback.setState({ status: 'paused' });
  await vi.advanceTimersByTimeAsync(250);
  expect(vi.mocked(native).mock.lastCall?.[1]).toMatchObject({
    presence: { playing: false, status: 'paused' },
  });
  usePlayback.setState({ status: 'stopped' });
  await vi.advanceTimersByTimeAsync(250);
  expect(vi.mocked(native).mock.lastCall?.[1]).toEqual({ presence: null });
  usePlayback.setState({ status: 'playing' });
  useApp.getState().previewAudio({ speed: 0.8 });
  await vi.advanceTimersByTimeAsync(250);
  expect(vi.mocked(native).mock.lastCall?.[1]).toMatchObject({
    presence: { playing: true, speed: 0.8 },
  });
  const snapshot = useApp.getState().snapshot!;
  useApp.setState({
    snapshot: {
      ...snapshot,
      preferences: {
        ...snapshot.preferences,
        experience: {
          ...snapshot.preferences.experience,
          discord: { ...snapshot.preferences.experience.discord, enabled: false },
        },
      },
    },
  });
  await vi.advanceTimersByTimeAsync(250);
  expect(vi.mocked(native).mock.lastCall?.[1]).toEqual({ presence: null });
  stop();
});
