import { create } from 'zustand';

export type StartupPhase =
  | 'assets'
  | 'settings'
  | 'audio'
  | 'connecting'
  | 'reconnecting'
  | 'library'
  | 'ready'
  | 'no-server'
  | 'connection-unavailable'
  | 'library-unavailable'
  | 'shell-ready'
  | 'error';
export const STARTUP_MESSAGES: Record<StartupPhase, string> = {
  assets: 'Loading assets...',
  settings: 'Restoring settings...',
  audio: 'Initializing audio engine...',
  connecting: 'Connecting to Navidrome...',
  reconnecting: 'Unable to connect to Navidrome',
  library: 'Loading music library...',
  ready: 'Ready',
  'no-server': 'Connect to Navidrome',
  'connection-unavailable': 'Unable to connect to Navidrome',
  'library-unavailable': 'Music library unavailable',
  'shell-ready': 'Settings loaded',
  error: 'Unable to start Rubix Player',
};
export const useStartup = create<{ phase: StartupPhase; complete: boolean; detail: string | null }>(
  () => ({
    phase: 'assets',
    complete: false,
    detail: null,
  }),
);
