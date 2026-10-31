import { vi } from 'vitest';
import { webDefaults } from '../src/platforms/preferences';
import type {
  IOSPlaybackState,
  IOSBootstrap,
  RubixShellBridge,
} from '../src/platforms/ios/contracts';
export const iosPlayback = (patch: Partial<IOSPlaybackState> = {}): IOSPlaybackState => ({
  sequence: 0,
  queue: [],
  index: -1,
  status: 'idle',
  time: 0,
  duration: 0,
  volume: 0.75,
  shuffle: false,
  repeat: 'off',
  error: null,
  recent: [],
  quality: 'original',
  downloadBytes: 0,
  downloadTotal: null,
  fromCache: false,
  ...patch,
});
export const iosBootstrap = (): IOSBootstrap => ({
  schemaVersion: 2,
  preferences: webDefaults(),
  endpoint: '',
  info: {
    name: 'Rubix Player',
    version: '0.3.0',
    build: '42',
    bundleIdentifier: 'com.rubix.player',
  },
  recoveredPreferences: false,
  capabilities: {
    milestone: 2,
    nativePlayback: true,
    networking: true,
    backgroundPlayback: false,
    effects: false,
    playbackMode: 'download-before-playback',
  },
});
export function iosBridge(): RubixShellBridge {
  return {
    bootstrap: vi.fn().mockResolvedValue(iosBootstrap()),
    savePreferences: vi.fn().mockResolvedValue(undefined),
    saveEndpoint: vi.fn().mockResolvedValue(undefined),
    importDocument: vi.fn().mockResolvedValue({ data: null }),
    exportDocument: vi.fn().mockResolvedValue({ saved: true }),
    restoreSession: vi
      .fn()
      .mockResolvedValue({
        session: { sequence: 1, status: 'signed-out' },
        playback: iosPlayback(),
      }),
    sessionState: vi.fn().mockResolvedValue({ sequence: 1, status: 'signed-out' }),
    login: vi
      .fn()
      .mockResolvedValue({
        session: {
          sequence: 2,
          status: 'authenticated',
          username: 'listener',
          namespace: 'a'.repeat(64),
        },
        playback: iosPlayback(),
      }),
    logout: vi
      .fn()
      .mockResolvedValue({
        session: { sequence: 3, status: 'signed-out' },
        playback: iosPlayback(),
      }),
    metadata: vi.fn().mockResolvedValue({ json: '{}' }),
    artwork: vi.fn().mockResolvedValue({ path: 'file:///cache/cover' }),
    playback: vi.fn().mockResolvedValue(iosPlayback({ sequence: 2 })),
    playbackState: vi.fn().mockResolvedValue(iosPlayback()),
    setVisible: vi.fn().mockResolvedValue(undefined),
    cacheUsage: vi.fn().mockResolvedValue({ bytes: 0, limit: 512 * 1048576 }),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
  };
}
