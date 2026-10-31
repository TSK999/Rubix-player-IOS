import type { PluginListenerHandle } from '@capacitor/core';
import type { Preferences, Snapshot } from '../../types/app';
import type { LaunchTheme } from '../../services/theme/resolve';

export interface IOSAppInfo {
  name: string;
  version: string;
  build: string;
  bundleIdentifier: string;
}
export interface IOSBootstrap {
  schemaVersion: 1;
  preferences?: unknown;
  endpoint: string;
  info: IOSAppInfo;
  capabilities: { milestone: 1; nativePlayback: false; networking: false };
  recoveredPreferences: boolean;
}
export interface RubixShellBridge {
  bootstrap(): Promise<IOSBootstrap>;
  savePreferences(value: { preferences: Preferences; appearance: LaunchTheme }): Promise<void>;
  saveEndpoint(value: { endpoint: string }): Promise<void>;
  importDocument(): Promise<{ data: unknown | null }>;
  exportDocument(value: {
    name: 'Rubix-Theme.json' | 'Rubix-Settings.json';
    data: unknown;
  }): Promise<{ saved: boolean }>;
  addListener(
    event: 'appStateChange',
    callback: (state: { active: boolean }) => void,
  ): Promise<PluginListenerHandle>;
}
export interface IOSState {
  snapshot: Snapshot;
  endpoint: string;
  info: IOSAppInfo;
  recoveredPreferences: boolean;
}
