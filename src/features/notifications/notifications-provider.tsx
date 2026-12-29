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
import { useMyProfile } from '@/features/profile';
import { expectsSystemBanner } from '@/features/push/foreground';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import type { Notification } from '@/types/database';

import { countUnread } from './api';
import { hasForegroundPush, onForegroundPush } from './foreground-push';

export const BANNER_AUTO_DISMISS_MS = 5000;

interface NotificationsContextValue {
  /** null until the first count loads (or when signed out / not verified). */
  unread: number | null;
  /** Most recent live notification to pop up as a foreground banner, or null. */
  banner: Notification | null;
  dismissBanner: () => void;
  refresh: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

function parseRealtimeNotification(raw: unknown): Notification | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.title !== 'string') return null;
  return row as unknown as Notification;
}

/**
 * Live unread count & foreground popup banner for verified members: initial query,
 * Realtime changes on the member's own rows (RLS-filtered), and a re-count when
 * the app returns to the foreground (covers missed Realtime events).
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
  const [bannerState, setBannerState] = useState<{ userId: string; item: Notification } | null>(
    null,
  );
  const shownBannerIds = useRef<Set<string>>(new Set());
  const key = supabase && userId ? `${userId}:${nonce}` : null;
  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  const dismissBanner = useCallback(() => setBannerState(null), []);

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
    let cancelled = false;
    let sequence = 0;
    let displayedSequence = 0;
    const pending = new Set<string>();
    const unsubscribePush = onForegroundPush((id) => {
      pending.delete(id);
      setBannerState((prev) => (prev?.userId === userId && prev.item.id === id ? null : prev));
    });

    const showBanner = (incoming: Notification, order: number) => {
      if (cancelled || hasForegroundPush(incoming.id) || order < displayedSequence) return;
      displayedSequence = order;
      setBannerState({ userId, item: incoming });
    };

    const channel = client
      .channel(`notifications:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const incoming = parseRealtimeNotification(payload.new);
            if (incoming && incoming.read_at === null && !shownBannerIds.current.has(incoming.id)) {
              shownBannerIds.current.add(incoming.id);
              if (shownBannerIds.current.size > 100) {
                const oldest = shownBannerIds.current.values().next().value;
                if (typeof oldest === 'string') shownBannerIds.current.delete(oldest);
              }
              sequence += 1;
              const order = sequence;
              if (Platform.OS === 'ios' || Platform.OS === 'android') {
                if (!hasForegroundPush(incoming.id)) {
                  pending.add(incoming.id);
                  expectsSystemBanner(userId, incoming)
                    .catch((error: unknown) => {
                      logger.error('Checking system notification banners failed', error);
                      return false;
                    })
                    .then((systemBanner) => {
                      if (!pending.delete(incoming.id)) return;
                      if (!systemBanner) showBanner(incoming, order);
                    });
                }
              } else {
                showBanner(incoming, order);
              }
            }
          } else if (payload.eventType === 'UPDATE') {
            const updated = payload.new as Record<string, unknown>;
            if (typeof updated.id === 'string' && updated.read_at) {
              pending.delete(updated.id);
            }
          } else if (payload.eventType === 'DELETE') {
            const removed = payload.old as Record<string, unknown>;
            if (typeof removed.id === 'string') {
              pending.delete(removed.id);
            }
          }
          refresh();
        },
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
      cancelled = true;
      pending.clear();
      unsubscribePush();
      sub.remove();
      void client.removeChannel(channel);
    };
  }, [userId, refresh]);

  const activeBanner = userId && bannerState?.userId === userId ? bannerState.item : null;

  useEffect(() => {
    if (!activeBanner) return;
    const timer = setTimeout(() => {
      setBannerState((prev) => (prev?.item.id === activeBanner.id ? null : prev));
    }, BANNER_AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [activeBanner]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      // Keeps the last count while a refresh is in flight.
      unread: userId && result?.userId === userId ? result.unread : null,
      banner: activeBanner,
      dismissBanner,
      refresh,
    }),
    [result, userId, activeBanner, dismissBanner, refresh],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotifications must be used inside <NotificationsProvider>.');
  return ctx;
}
