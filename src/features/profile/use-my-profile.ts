import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

import { useSession } from '@/features/auth';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

type Settled =
  | { status: 'ready'; profile: Profile }
  | { status: 'missing' }
  | { status: 'error'; message: string };

export type MyProfileState = { status: 'idle' } | { status: 'loading' } | Settled;

export type MyProfile = MyProfileState & { reload: () => void; refreshing: boolean };

/** Loads the signed-in user's own profile row (RLS: users can always read their own). */
function useMyProfileQuery(): MyProfile {
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [nonce, setNonce] = useState(0);
  const requestKey = supabase && userId ? `${userId}:${nonce}` : null;
  const [result, setResult] = useState<{ userId: string; key: string; state: Settled } | null>(
    null,
  );

  useEffect(() => {
    const client = supabase;
    if (!client || !userId || !requestKey) return;
    let cancelled = false;
    void client
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        let state: Settled;
        if (error) {
          logger.error('Failed to load profile', error);
          state = {
            status: 'error',
            message: 'We couldn’t load your profile. Check your connection and try again.',
          };
        } else if (!data) {
          state = { status: 'missing' };
        } else {
          state = { status: 'ready', profile: data };
        }
        setResult({ userId, key: requestKey, state });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, requestKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  let state: MyProfileState;
  let refreshing = false;
  if (!requestKey || !userId) {
    state = { status: 'idle' };
  } else if (result && result.userId === userId) {
    // Keep the last known profile state rendered while reload() is in flight to avoid a blank flash.
    state = result.state;
    refreshing = result.key !== requestKey;
  } else {
    state = { status: 'loading' };
  }

  return { ...state, reload, refreshing };
}

const MyProfileContext = createContext<MyProfile | null>(null);

/** One shared copy of the signed-in user's profile (routing, profile tab, forms). */
export function MyProfileProvider({ children }: { children: ReactNode }) {
  const value = useMyProfileQuery();
  return createElement(MyProfileContext.Provider, { value }, children);
}

export function useMyProfile(): MyProfile {
  const ctx = useContext(MyProfileContext);
  if (!ctx) throw new Error('useMyProfile must be used inside <MyProfileProvider>.');
  return ctx;
}
