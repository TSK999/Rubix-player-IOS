import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { RUBIX_ANON_KEY, RUBIX_BACKEND_URL } from './config';
import { accountStorage, AUTH_STORAGE_KEY } from './storage';
import type { Database } from './database.types';
let instance: SupabaseClient<Database> | undefined;
export function rubixClient() {
  return (instance ??= createClient<Database>(RUBIX_BACKEND_URL, RUBIX_ANON_KEY, {
    auth: {
      storage: accountStorage(),
      storageKey: AUTH_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    realtime: { params: { eventsPerSecond: 10 } },
    global: { headers: { 'X-Client-Info': 'rubix-player/0.5.0' } },
  }));
}
