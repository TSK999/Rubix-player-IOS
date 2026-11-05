import type { Preferences } from '../types/app';
import type { LaunchTheme } from '../services/theme/resolve';

declare global {
  interface Window {
    __RUBIX_STARTUP__?: {
      preferences: Preferences;
      hasSavedServer: boolean;
      appearance: LaunchTheme;
    };
    __RUBIX_STARTUP_ATTACHED__?: boolean;
  }
}

export function launchSettings() {
  return typeof window === 'undefined' ? undefined : window.__RUBIX_STARTUP__;
}
