import Constants from 'expo-constants';
import { usePathname } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Platform } from 'react-native';

import { useSession } from '@/features/auth';
import { supabase } from '@/lib/supabase';
import { logger } from '@/lib/logger';

import {
  decideGate,
  parseAppConfig,
  parseCachedConfig,
  type AppConfig,
  type GateDecision,
} from './logic';
import { readCachedConfig, writeCachedConfig } from './storage';

interface CachedShape extends AppConfig {
  /** The signed-in user the cached is_owner belongs to (null when signed out). */
  owner_user_id: string | null;
}

interface AppConfigState {
  decision: GateDecision;
  config: AppConfig | null;
  refresh: () => void;
}

const AppConfigContext = createContext<AppConfigState>({
  decision: 'none',
  config: null,
  refresh: () => undefined,
});

function installedVersion(): { version: string | null; build: string | null } {
  const c = Constants as unknown as {
    nativeApplicationVersion?: string | null;
    nativeBuildVersion?: string | null;
    expoConfig?: { version?: string } | null;
  };
  return {
    version: c.nativeApplicationVersion ?? c.expoConfig?.version ?? null,
    build: c.nativeBuildVersion ?? null,
  };
}

/**
 * Loads public.app_config at cold start and every time the app returns to the
 * foreground. Offline: uses the last known config; if none was ever loaded, the
 * user is let in. A device that has seen app_locked keeps that state offline,
 * because the cache is only replaced by a successful server response.
 */
export function AppConfigProvider({ children }: { children: ReactNode }) {
  const { status, session } = useSession();
  const userId = status === 'signed_in' ? (session?.user.id ?? null) : null;
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [cachedOwnerUser, setCachedOwnerUser] = useState<string | null>(null);
  const loadedCache = useRef(false);

  const refresh = useCallback(async () => {
    const client = supabase;
    if (!loadedCache.current) {
      loadedCache.current = true;
      const text = await readCachedConfig();
      const cached = parseCachedConfig(text);
      if (cached) {
        setConfig((prev) => prev ?? cached);
        try {
          const raw = JSON.parse(text ?? '{}') as { owner_user_id?: unknown };
          setCachedOwnerUser(typeof raw.owner_user_id === 'string' ? raw.owner_user_id : null);
        } catch {
          // ignore
        }
      }
    }
    if (!client) return;
    try {
      const signedIn = !!userId;
      const res = signedIn
        ? await client.rpc('get_app_config')
        : await client
            .from('app_config')
            .select(
              'app_locked,gate_title,gate_message,update_title,update_message,min_ios_version,min_ios_build,min_android_version,min_android_build,ios_update_url,android_update_url',
            )
            .eq('id', true)
            .maybeSingle();
      if (res.error || !res.data) {
        if (res.error) logger.warn('App config fetch failed; using last known config', res.error);
        return;
      }
      const parsed = parseAppConfig(res.data);
      if (!parsed) return;
      setConfig(parsed);
      setCachedOwnerUser(parsed.is_owner ? userId : null);
      const toCache: CachedShape = { ...parsed, owner_user_id: parsed.is_owner ? userId : null };
      await writeCachedConfig(JSON.stringify(toCache));
    } catch (e) {
      logger.warn('App config fetch failed; using last known config', e);
    }
  }, [userId]);

  useEffect(() => {
    // Load after the first paint; the cached config is read first inside refresh.
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [refresh]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const value = useMemo<AppConfigState>(() => {
    const installed = installedVersion();
    const isOwner = !!userId && !!config?.is_owner && cachedOwnerUser === userId;
    const decision = decideGate({
      config,
      isOwner,
      platform: Platform.OS,
      currentVersion: installed.version,
      currentBuild: installed.build,
    });
    return { decision, config, refresh: () => void refresh() };
  }, [config, userId, cachedOwnerUser, refresh]);

  return <AppConfigContext.Provider value={value}>{children}</AppConfigContext.Provider>;
}

export function useAppConfig(): AppConfigState {
  return useContext(AppConfigContext);
}

export function useCurrentPathname(): string {
  return usePathname();
}
