import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { NotificationRow } from '@/components/notification-row';
import { Button, EmptyState, ErrorState, LoadingState, Notice, Screen } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  NOTIFICATIONS_PAGE_SIZE,
  deleteNotification,
  listNotifications,
  markAllRead,
  markRead,
  notificationHref,
  useNotifications,
} from '@/features/notifications';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Notification } from '@/types/database';

export default function NotificationsScreen() {
  const { spacing } = useTheme();
  const { unread, refresh } = useNotifications();
  const firstPage = useQuery(
    `notifications:${unread ?? ''}`,
    () => listNotifications(),
    'We couldn’t load notifications.',
    { keepPrevious: true },
  );
  const [older, setOlder] = useState<{ base: Notification[]; rows: Notification[]; done: boolean }>(
    {
      base: [],
      rows: [],
      done: false,
    },
  );
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  if (firstPage.status === 'idle' || firstPage.status === 'loading') return <LoadingState />;
  if (firstPage.status === 'error') {
    return (
      <ErrorState
        message={firstPage.message}
        retry={{ label: 'Try again', onPress: firstPage.reload }}
      />
    );
  }

  // Older pages belong to the first page they were loaded after.
  const extra = older.base === firstPage.data ? older : { rows: [], done: false };
  const rows = [...firstPage.data, ...extra.rows];
  const canLoadMore = !extra.done && firstPage.data.length === NOTIFICATIONS_PAGE_SIZE;

  async function run(action: () => Promise<unknown>, label: string) {
    setError(null);
    try {
      await action();
      refresh();
      // Deleting a read notification doesn't change the unread count, so reload too.
      firstPage.reload();
    } catch (e) {
      logger.warn(label, e);
      setError(authErrorMessage(e));
    }
  }

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last || firstPage.status !== 'ready') return;
    setLoadingMore(true);
    try {
      const next = await listNotifications(last.created_at);
      setOlder({
        base: firstPage.data,
        rows: [...extra.rows, ...next],
        done: next.length < NOTIFICATIONS_PAGE_SIZE,
      });
    } catch (e) {
      logger.warn('Load more notifications failed', e);
      setError(authErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={firstPage.reload}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {(unread ?? 0) > 0 ? (
          <Button
            label="Mark all read"
            variant="outline"
            size="md"
            fullWidth={false}
            onPress={() => void run(markAllRead, 'Mark all read failed')}
          />
        ) : null}
        <Button
          label="Settings"
          variant="ghost"
          size="md"
          fullWidth={false}
          onPress={() => router.push('/notification-settings')}
        />
      </View>
      {error ? <Notice tone="error" message={error} /> : null}
      {rows.length === 0 ? (
        <EmptyState
          icon="notifications-outline"
          title="No notifications"
          message="Event reminders, announcements, posts and account updates show up here."
        />
      ) : (
        rows.map((n) => (
          <NotificationRow
            key={n.id}
            notification={n}
            onPress={() => {
              if (!n.read_at) void run(() => markRead(n.id), 'Mark read failed');
              const href = notificationHref(n.data);
              if (href) router.push(href);
            }}
            onLongPress={() =>
              Alert.alert('Delete notification?', n.title, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () =>
                    void run(() => deleteNotification(n.id), 'Delete notification failed'),
                },
              ])
            }
          />
        ))
      )}
      {canLoadMore ? (
        <Button
          label="Load older"
          variant="ghost"
          loading={loadingMore}
          onPress={() => void loadMore()}
        />
      ) : null}
    </Screen>
  );
}
