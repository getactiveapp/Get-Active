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
import { AppState } from 'react-native';

import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { expectsSystemBanner } from '@/features/push/foreground';
import { logger } from '@/lib/logger';
import type { Notification } from '@/types/database';

import { countUnread, recentUnreadNotifications } from './api';
import { hasForegroundPush, onForegroundPush } from './foreground-push';

export const BANNER_AUTO_DISMISS_MS = 5000;
/** Lightweight unread-count poll while the app is active in the foreground (no Realtime socket). */
export const FOREGROUND_POLL_MS = 60_000;

interface NotificationsContextValue {
  /** Unread notification count, or null while signed out or not yet loaded. */
  unread: number | null;
  /** The newest in-app notification banner to display at the top of the screen, if any. */
  banner: Notification | null;
  dismissBanner: () => void;
  refresh: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

interface UnreadState {
  userId: string;
  unread: number;
}

interface BannerState {
  userId: string;
  item: Notification;
}

/**
 * Keeps the unread badge current and surfaces in-app fallback banners without holding a per-user
 * Supabase Realtime connection (F-09, 20k-user scale).
 *
 * Updates are driven by:
 * - foreground push notifications (immediate refresh + duplicate banner suppression)
 * - app foreground resume (AppState -> 'active')
 * - explicit refresh() calls after reading/deleting notifications
 * - a lightweight 60-second foreground-only unread-count poll (paused in background)
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const profile = useMyProfile();
  const userId =
    profile.status === 'ready' && profile.profile.verification_status === 'verified'
      ? (session?.user.id ?? null)
      : null;
  const [result, setResult] = useState<UnreadState | null>(null);
  const [bannerState, setBannerState] = useState<BannerState | null>(null);

  const userIdRef = useRef<string | null>(userId);
  const prevUnreadRef = useRef<{ userId: string; count: number } | null>(null);
  const seenBannerIdsRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<Set<string>>(new Set());
  const sessionEpochRef = useRef(0);

  const dismissBanner = useCallback(() => setBannerState(null), []);

  const maybeShowBanner = useCallback((forUserId: string, item: Notification, epoch: number) => {
    if (seenBannerIdsRef.current.has(item.id) || hasForegroundPush(item.id)) return;
    seenBannerIdsRef.current.add(item.id);
    pendingRef.current.add(item.id);

    void expectsSystemBanner(forUserId, item)
      .catch((error: unknown) => {
        logger.error('Checking system notification banners failed', error);
        return false;
      })
      .then((systemBannerExpected) => {
        const stillPending = pendingRef.current.delete(item.id);
        if (!stillPending || sessionEpochRef.current !== epoch || userIdRef.current !== forUserId) {
          return;
        }
        if (systemBannerExpected || hasForegroundPush(item.id)) return;
        setBannerState({ userId: forUserId, item });
      });
  }, []);

  const refresh = useCallback(() => {
    if (!userId) return;
    const forUser = userId;
    const epoch = sessionEpochRef.current;

    void countUnread()
      .then(async (unread) => {
        if (sessionEpochRef.current !== epoch || userIdRef.current !== forUser) return;
        const prev = prevUnreadRef.current?.userId === forUser ? prevUnreadRef.current.count : null;
        prevUnreadRef.current = { userId: forUser, count: unread };
        setResult({ userId: forUser, unread });

        if (unread === 0) {
          pendingRef.current.clear();
          setBannerState((cur) => (cur?.userId === forUser ? null : cur));
          return;
        }

        // Only fetch recent unread rows when the unread count actually increased
        // (or when checking whether a pending banner was already read).
        if (
          (prev !== null && unread > prev) ||
          (prev !== null && unread < prev && pendingRef.current.size > 0)
        ) {
          const recent = await recentUnreadNotifications();
          if (sessionEpochRef.current !== epoch || userIdRef.current !== forUser) return;
          if (!recent.length) {
            pendingRef.current.clear();
            return;
          }
          if (unread > prev) {
            const unseen = recent.find((item) => !seenBannerIdsRef.current.has(item.id));
            if (unseen) maybeShowBanner(forUser, unseen, epoch);
          } else {
            const unreadIds = new Set(recent.map((item) => item.id));
            for (const pendingId of [...pendingRef.current]) {
              if (!unreadIds.has(pendingId)) pendingRef.current.delete(pendingId);
            }
          }
        }
      })
      .catch((e: unknown) => {
        logger.warn('Counting unread notifications failed', e);
      });
  }, [userId, maybeShowBanner]);

  useEffect(() => {
    userIdRef.current = userId;
    sessionEpochRef.current += 1;
    const pending = pendingRef.current;
    pending.clear();
    seenBannerIdsRef.current.clear();
    prevUnreadRef.current = null;
    if (!userId) return;

    refresh();

    const unsubscribePush = onForegroundPush((id) => {
      pending.delete(id);
      seenBannerIdsRef.current.add(id);
      setBannerState((prev) => (prev?.item.id === id ? null : prev));
      refresh();
    });

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const startPoll = () => {
      if (pollTimer) return;
      pollTimer = setInterval(() => {
        if (AppState.currentState === 'active') refresh();
      }, FOREGROUND_POLL_MS);
    };
    const stopPoll = () => {
      if (!pollTimer) return;
      clearInterval(pollTimer);
      pollTimer = null;
    };

    if (AppState.currentState === 'active') startPoll();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh();
        startPoll();
      } else {
        stopPoll();
      }
    });

    return () => {
      sessionEpochRef.current += 1;
      pending.clear();
      stopPoll();
      unsubscribePush();
      sub.remove();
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
