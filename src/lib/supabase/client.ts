import 'react-native-url-polyfill/auto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus } from 'react-native';

import { supabaseEnv } from '@/config/env';
import type { Database } from '@/types/database';

import { secureSessionStorage } from './secure-storage';

export type GetActiveSupabaseClient = SupabaseClient<Database>;

/**
 * The single Supabase client for the app, or `null` when env is not configured.
 * Screens must handle the `null` case with a clear configuration error instead of
 * crashing (spec §51).
 *
 * Only the anon/publishable key is ever shipped. Every permission decision is enforced
 * by Postgres Row Level Security (supabase/migrations), never by the client (spec §47).
 */
export const supabase: GetActiveSupabaseClient | null = supabaseEnv.ok
  ? createClient<Database>(supabaseEnv.value.url, supabaseEnv.value.anonKey, {
      auth: {
        storage: secureSessionStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
    })
  : null;

/**
 * Only refresh tokens while the app is in the foreground, as recommended by Supabase
 * for React Native. Returns an unsubscribe function.
 */
export function startAuthAutoRefresh(): () => void {
  const client = supabase;
  if (!client) return () => undefined;
  const handle = (state: AppStateStatus | string) => {
    if (state === 'active') {
      void client.auth.startAutoRefresh();
    } else {
      void client.auth.stopAutoRefresh();
    }
  };
  const initial = AppState.currentState;
  if (initial) handle(initial);
  const sub = AppState.addEventListener('change', handle);
  return () => sub.remove();
}
