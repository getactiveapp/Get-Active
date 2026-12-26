import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import { notificationHref } from '@/features/notifications/routes';
import { useNow } from '@/lib/use-now';
import { useTheme } from '@/theme';
import type { Notification } from '@/types/database';

export function timeAgo(iso: string, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationRow({
  notification,
  onPress,
  onLongPress,
}: {
  notification: Notification;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const unread = notification.read_at === null;
  const hasDestination = notificationHref(notification.data) !== null;
  const now = useNow();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${notification.title}. ${notification.body}`}
      accessibilityHint={onLongPress ? 'Long press to delete' : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: spacing.md,
        padding: spacing.md,
        borderRadius: radius.md,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <View
        style={{
          width: 10,
          height: 10,
          marginTop: 6,
          borderRadius: 5,
          backgroundColor: unread ? colors.primary : 'transparent',
        }}
      />
      <View style={{ flex: 1, gap: spacing.xs }}>
        <Text variant="bodyStrong">{notification.title}</Text>
        {notification.body ? <Text color="textMuted">{notification.body}</Text> : null}
        <Text variant="caption" color="textMuted">
          {timeAgo(notification.created_at, now)}
        </Text>
      </View>
      {hasDestination ? (
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      ) : null}
    </Pressable>
  );
}
