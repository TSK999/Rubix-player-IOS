import type { AudioPreferences } from './audio';
import type { ExperiencePreferences } from './experience';
export interface ServerConfig {
  url: string;
  username: string;
}
export interface Preferences {
  volume: number;
  streamQuality: 'original' | '320' | '192' | '128';
  compact: boolean;
  interfaceScale: number;
  minimizeToTray: boolean;
  sidebarCollapsed: boolean;
  preloadNext: boolean;
  audio: AudioPreferences;
  experience: ExperiencePreferences;
}
export interface Snapshot {
  server: ServerConfig | null;
  preferences: Preferences;
  connected: boolean;
  mediaBaseUrl: string;
  version: string;
  restoreError: string | null;
}
export type Page =
  | 'statistics'
  | 'home'
  | 'albums'
  | 'artists'
  | 'tracks'
  | 'playlists'
  | 'favorites'
  | 'recent'
  | 'search'
  | 'settings';
export type Route = { page: Page } | { page: 'album' | 'artist' | 'playlist'; id: string };
