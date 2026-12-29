import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/features/auth';
import { markRead, notificationHref, useNotifications } from '@/features/notifications';
import { recordForegroundPush } from '@/features/notifications/foreground-push';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import type { Json } from '@/types/database';

import { ensurePushPermissionAndRegister, syncAppBadgeCount } from './device';

// While the app is open, show the regular system banner. NotificationsProvider suppresses
// the in-app banner for the same notification.
Notifications.setNotificationHandler({
  handleNotification: (notification) => {
    recordForegroundPush(notification);
    return Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
  },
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
 * Prompts verified members for push permission once after sign-in, keeps the phone's push
 * token current, syncs the app icon badge count, and opens the right screen when a push is tapped.
 */
export function PushSync() {
  const { session } = useSession();
  const profile = useMyProfile();
  const { unread } = useNotifications();
  const userId =
    profile.status === 'ready' && profile.profile.verification_status === 'verified'
      ? (session?.user.id ?? null)
      : null;

  useEffect(() => {
    if (!userId) return;
    ensurePushPermissionAndRegister(userId).catch((e: unknown) =>
      logger.warn('Setting up push notifications failed', e),
    );
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      void syncAppBadgeCount(0);
      return;
    }
    if (unread !== null) {
      void syncAppBadgeCount(unread);
    }
  }, [userId, unread]);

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
