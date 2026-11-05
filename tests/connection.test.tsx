// @vitest-environment jsdom
import { defaultExperience } from '../src/types/experience';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connection } from '../src/services/navidrome/api';
import { useApp } from '../src/stores/app';
import { Connect } from '../src/pages/Connect';
import { defaultAudioPreferences } from '../src/types/audio';

vi.mock('../src/services/playback/engine', () => ({ player: { initialize: vi.fn() } }));
vi.mock('../src/services/navidrome/api', async (original) => {
  const api = await original<typeof import('../src/services/navidrome/api')>();
  return { ...api, desktopAvailable: true, connection: { ...api.connection, connect: vi.fn() } };
});
beforeEach(() => {
  useApp.setState({ snapshot: null, startupError: null });
  vi.clearAllMocks();
});
afterEach(cleanup);
it('shows authentication errors and sends entered credentials only to native IPC', async () => {
  vi.mocked(connection.connect).mockRejectedValue(
    new Error('Authentication failed. Check your username and password.'),
  );
  render(<Connect />);
  fireEvent.change(screen.getByLabelText('Server URL'), {
    target: { value: 'http://localhost:4533' },
  });
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'listener' } });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'private-test-password' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Connect' }).closest('form')!);
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain('Authentication failed'),
  );
  expect(connection.connect).toHaveBeenCalledWith(
    'http://localhost:4533',
    'listener',
    'private-test-password',
  );
  expect(JSON.stringify(localStorage)).not.toContain('private-test-password');
});
it('applies a successful secure connection to the application state', async () => {
  vi.mocked(connection.connect).mockResolvedValue({
    connected: true,
    server: { url: 'https://music.example/', username: 'listener' },
    mediaBaseUrl: 'http://127.0.0.1:12345/cap',
    version: '0.3.0',
    restoreError: null,
    preferences: {
      audio: defaultAudioPreferences(),
      experience: defaultExperience(),
      volume: 0.7,
      streamQuality: 'original',
      compact: false,
      interfaceScale: 1,
      minimizeToTray: false,
      sidebarCollapsed: false,
      preloadNext: true,
    },
  });
  render(<Connect />);
  fireEvent.change(screen.getByLabelText('Server URL'), {
    target: { value: 'https://music.example' },
  });
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'listener' } });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'private-test-password' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Connect' }).closest('form')!);
  await waitFor(() => expect(useApp.getState().snapshot?.connected).toBe(true));
  expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
  expect(JSON.stringify(useApp.getState().snapshot)).not.toContain('private-test-password');
});
