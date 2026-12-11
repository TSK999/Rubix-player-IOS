import type { PluginListenerHandle } from '@capacitor/core';
import type { Preferences, Snapshot } from '../../types/app';
import type { LaunchTheme } from '../../services/theme/resolve';
import type { PlaybackState } from '../../stores/playback';
import type { Track } from '../../types/music';
export interface IOSAppInfo {
  name: string;
  version: string;
  build: string;
  bundleIdentifier: string;
}
export interface IOSSession {
  sequence: number;
  status: 'signed-out' | 'authenticated' | 'offline';
  username?: string;
  namespace?: string;
  message?: string;
}
export interface IOSPlaybackState extends PlaybackState {
  audio?: Pick<
    import('../../types/audio').AudioPreferences,
    'speed' | 'preservePitch' | 'eqEnabled' | 'gains' | 'preamp'
  >;
  sequence: number;
  listenedSeconds?: number;
  downloadBytes: number;
  downloadTotal?: number | null;
  fromCache: boolean;
  delivered?: {
    codec: string;
    sampleRate: number;
    channels: number;
    bitDepth?: number;
    duration: number;
  } | null;
}
export interface IOSPlaybackPosition {
  sequence: number;
  entryKey?: string | null;
  time: number;
  duration: number;
  status: PlaybackState['status'];
  listenedSeconds?: number;
  downloadBytes: number;
  downloadTotal?: number | null;
}
export interface IOSSessionResult {
  session: IOSSession;
  playback: IOSPlaybackState;
}
export type IOSPlaybackCommand =
  | {
      command: 'loadQueue';
      tracks: Track[];
      index: number;
      quality: Preferences['streamQuality'];
      autoplay?: boolean;
    }
  | { command: 'session'; id: string; inherited?: number; scrobble?: string }
  | { command: 'enqueue'; tracks: Track[]; next: boolean }
  | { command: 'play' | 'pause' | 'stop' | 'next' | 'previous' }
  | { command: 'seek'; time: number }
  | { command: 'select'; index: number; autoplay: boolean }
  | { command: 'volume'; volume: number }
  | { command: 'quality'; quality: Preferences['streamQuality'] }
  | { command: 'shuffle'; shuffle: boolean }
  | { command: 'repeat'; repeat: PlaybackState['repeat'] }
  | { command: 'remove'; key: string }
  | { command: 'move'; key: string; direction: -1 | 1 }
  | { command: 'clear'; upcomingOnly: boolean; exceptCurrent?: boolean };
export interface IOSBootstrap {
  schemaVersion: 3;
  preferences?: unknown;
  endpoint: string;
  info: IOSAppInfo;
  capabilities: {
    milestone: 3;
    nativePlayback: true;
    networking: true;
    backgroundPlayback: true;
    effects: true;
    playbackMode: 'progressive-streaming';
  };
  recoveredPreferences: boolean;
}
export interface RubixShellBridge {
  restoreListening?(value: {
    event: import('../../services/rubix/database.types').ListenRow;
  }): Promise<void>;
  configureListening?(value: { user?: string; server?: string; device?: string }): Promise<void>;
  listeningEvents?(value: { user: string }): Promise<{
    events: (import('../../services/rubix/database.types').ListenRow & {
      eligible_seconds?: number;
    })[];
  }>;
  acknowledgeListening?(value: { user: string; ids: string[] }): Promise<void>;
  offlineTracks?(): Promise<{
    items: {
      track: Track;
      quality: Preferences['streamQuality'];
      bytes: number;
      savedAt: number;
    }[];
  }>;
  downloadTrack?(value: { track: Track; quality: Preferences['streamQuality'] }): Promise<void>;
  cancelDownload?(value: { id: string }): Promise<void>;
  removeDownload?(value: { id: string; quality: string }): Promise<void>;
  addListener(
    event: 'downloadProgress',
    callback: (state: { id: string; bytes: number; total: number }) => void,
  ): Promise<PluginListenerHandle>;
  accountStorage?(value: {
    operation: 'get' | 'set' | 'remove';
    key: string;
    value?: string;
  }): Promise<{ value?: string | null }>;
  bootstrap(): Promise<IOSBootstrap>;
  savePreferences(value: { preferences: Preferences; appearance: LaunchTheme }): Promise<void>;
  saveEndpoint(value: { endpoint: string }): Promise<void>;
  importDocument(): Promise<{ data: unknown | null }>;
  exportDocument(value: {
    name: 'Rubix-Theme.json' | 'Rubix-Settings.json';
    data: unknown;
  }): Promise<{ saved: boolean }>;
  restoreSession(): Promise<IOSSessionResult>;
  sessionState(): Promise<IOSSession>;
  login(value: { username: string; password: string }): Promise<IOSSessionResult>;
  logout(): Promise<IOSSessionResult>;
  metadata(value: { endpoint: string; params: string[][] }): Promise<{ json: string }>;
  artwork(value: { id: string; size: number }): Promise<{ path: string }>;
  playback(value: IOSPlaybackCommand): Promise<IOSPlaybackState>;
  playbackState(): Promise<IOSPlaybackState>;
  setVisible(value: { visible: boolean }): Promise<void>;
  equalizerResponse(): Promise<{ response: { frequencies: number[]; db: number[] } | null }>;
  cacheUsage(): Promise<{ bytes: number; limit: number }>;
  addListener(
    event: 'appStateChange',
    callback: (state: { active: boolean }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'playbackState',
    callback: (state: IOSPlaybackState) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'playbackPosition',
    callback: (state: IOSPlaybackPosition) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'sessionState',
    callback: (state: IOSSession) => void,
  ): Promise<PluginListenerHandle>;
}
export interface IOSState {
  snapshot: Snapshot;
  endpoint: string;
  info: IOSAppInfo;
  recoveredPreferences: boolean;
}
