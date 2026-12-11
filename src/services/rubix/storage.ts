import type { SupportedStorage } from '@supabase/supabase-js';
import { desktopAvailable } from '../navidrome/api';

export const AUTH_STORAGE_KEY = 'rubix-player-auth-v1';
export function accountStorage(): SupportedStorage {
  const validate = (key: string) => {
    if (!/^rubix-player-auth-v1(?:-code-verifier)?$/.test(key))
      throw Error('Invalid account storage key.');
  };
  if (import.meta.env.VITE_PLATFORM === 'ios') {
    const call = async (operation: 'get' | 'set' | 'remove', key: string, value?: string) => {
      validate(key);
      const { RubixShell } = await import('../../platforms/ios/adapter');
      if (!RubixShell.accountStorage)
        throw Error('Update the iOS app to enable secure Rubix accounts.');
      return (await RubixShell.accountStorage({ operation, key, value })).value ?? null;
    };
    return {
      getItem: (key) => call('get', key),
      setItem: async (key, value) => {
        await call('set', key, value);
      },
      removeItem: async (key) => {
        await call('remove', key);
      },
    };
  }
  if (desktopAvailable) {
    const call = async (operation: string, key: string, value?: string) => {
      validate(key);
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke<string | null>('account_storage', { operation, key, value });
    };
    return {
      getItem: (key) => call('get', key),
      setItem: async (key, value) => {
        await call('set', key, value);
      },
      removeItem: async (key) => {
        await call('remove', key);
      },
    };
  }
  // Tab-scoped browser sessions. Never a fallback for either native platform.
  return {
    getItem: (key) => {
      validate(key);
      return sessionStorage.getItem(key);
    },
    setItem: (key, value) => {
      validate(key);
      sessionStorage.setItem(key, value);
    },
    removeItem: (key) => {
      validate(key);
      sessionStorage.removeItem(key);
    },
  };
}
