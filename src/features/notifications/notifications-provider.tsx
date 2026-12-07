import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';

import { countUnread } from './api';

interface NotificationsContextValue {
  /** null until the first count loads (or when signed out / not verified). */
  unread: number | null;
  refresh: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

/**
 * Live unread count for verified members: initial query, Realtime changes on
 * the member's own rows (RLS-filtered), and a re-count when the app returns
 * to the foreground (covers missed Realtime events).
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const profile = useMyProfile();
  const userId =
    profile.status === 'ready' && profile.profile.verification_status === 'verified'
      ? (session?.user.id ?? null)
      : null;
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ userId: string; unread: number } | null>(null);
  const key = supabase && userId ? `${userId}:${nonce}` : null;
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!key || !userId) return;
    let cancelled = false;
    countUnread()
      .then((unread) => {
        if (!cancelled) setResult({ userId, unread });
      })
      .catch((error: unknown) => logger.error('Failed to count notifications', error));
    return () => {
      cancelled = true;
    };
  }, [key, userId]);

  useEffect(() => {
    const client = supabase;
    if (!client || !userId) return;
    const channel = client
      .channel(`notifications:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        () => refresh(),
      )
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          logger.warn('Notifications live updates unavailable', error ?? status);
        }
      });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      sub.remove();
      void client.removeChannel(channel);
    };
  }, [userId, refresh]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      // Keeps the last count while a refresh is in flight.
      unread: userId && result?.userId === userId ? result.unread : null,
      refresh,
    }),
    [result, userId, refresh],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotifications must be used inside <NotificationsProvider>.');
  return ctx;
}
