import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/features/auth';
import { markRead, notificationHref } from '@/features/notifications';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import type { Json } from '@/types/database';

import { syncPushRegistration } from './device';

// Pushes that arrive while the app is open show as a banner too (the in-app list updates live).
Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
});

function openFromPush(response: Notifications.NotificationResponse) {
  const data = response.notification.request.content.data as Json;
  const href = notificationHref(data);
  const id =
    data && typeof data === 'object' && !Array.isArray(data) ? data.notification_id : undefined;
  if (typeof id === 'string') {
    markRead(id).catch((e: unknown) => logger.warn('Marking a pushed notification read failed', e));
  }
  router.push(href ?? '/notifications');
}

/**
 * Keeps this phone's push registration current for the signed-in, verified member and opens
 * the right screen when a push is tapped. It never asks for permission by itself: members turn
 * push on from Notification settings.
 */
export function PushSync() {
  const { session } = useSession();
  const profile = useMyProfile();
  const userId =
    profile.status === 'ready' && profile.profile.verification_status === 'verified'
      ? (session?.user.id ?? null)
      : null;

  useEffect(() => {
    if (!userId) return;
    syncPushRegistration().catch((e: unknown) =>
      logger.warn('Refreshing the push registration failed', e),
    );
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const last = Notifications.getLastNotificationResponse();
    if (last) {
      Notifications.clearLastNotificationResponse();
      openFromPush(last);
    }
    const sub = Notifications.addNotificationResponseReceivedListener(openFromPush);
    return () => sub.remove();
  }, [userId]);

  return null;
}
