import Constants from 'expo-constants';

/**
 * Typed, validated access to runtime configuration.
 *
 * EXPO_PUBLIC_* variables are inlined into the bundle at build time by Metro, so they
 * must be referenced with the full `process.env.EXPO_PUBLIC_X` expression (no dynamic
 * lookups). Only PUBLIC values may live here; secrets stay server-side (Supabase Edge
 * Functions / EAS secrets), per spec §31, §48 and §53.
 */

export type AppVariant = 'development' | 'preview' | 'production';

export interface SupabaseEnv {
  url: string;
  anonKey: string;
}

export type EnvResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function readVariant(): AppVariant {
  const v: unknown = Constants.expoConfig?.extra?.appVariant;
  return v === 'preview' || v === 'production' ? v : 'development';
}

export const appVariant: AppVariant = readVariant();
export const isDevelopment = appVariant === 'development';
export const isProduction = appVariant === 'production';

function validateSupabase(
  url: string | undefined,
  anonKey: string | undefined,
): EnvResult<SupabaseEnv> {
  if (!url || !anonKey) {
    return {
      ok: false,
      reason:
        'Supabase is not configured. Copy .env.example to .env and set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'EXPO_PUBLIC_SUPABASE_URL is not a valid URL.' };
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLocal && !isProduction)) {
    return { ok: false, reason: 'EXPO_PUBLIC_SUPABASE_URL must use https.' };
  }
  if (url.includes('your-dev-project-ref') || anonKey.startsWith('your-')) {
    return { ok: false, reason: 'Supabase env values are still the .env.example placeholders.' };
  }
  return { ok: true, value: { url, anonKey } };
}

export const supabaseEnv: EnvResult<SupabaseEnv> = validateSupabase(
  process.env.EXPO_PUBLIC_SUPABASE_URL,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
);
