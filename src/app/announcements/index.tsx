import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Badge, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { audienceLabel, formatAnnouncementDate, listAnnouncements } from '@/features/announcements';
import { useCampus } from '@/features/events';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Spec §32: official university announcements meant for you, newest first. */
export default function AnnouncementsScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const timeZone = campus.university?.timezone ?? 'America/New_York';
  const list = useQuery(
    'announcements',
    () => listAnnouncements(),
    'We couldn’t load announcements.',
  );

  if (list.status === 'idle' || list.status === 'loading') return <LoadingState />;
  if (list.status === 'error') {
    return (
      <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
    );
  }
  if (list.data.length === 0) {
    return (
      <EmptyState
        icon="megaphone-outline"
        title="No announcements"
        message="Official announcements from your university show up here."
      />
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={list.reload}>
      {list.data.map((a) => (
        <Pressable
          key={a.id}
          accessibilityRole="button"
          accessibilityLabel={`Announcement: ${a.title}`}
          onPress={() => router.push(`/announcements/${a.id}`)}
        >
          <Card style={{ gap: spacing.xs }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Badge label="Official" tone="brand" />
              <Text variant="caption" color="textMuted">
                {formatAnnouncementDate(a.created_at, timeZone)}
              </Text>
            </View>
            <Text variant="bodyStrong">{a.title}</Text>
            <Text numberOfLines={3}>{a.body}</Text>
            <Text variant="caption" color="textMuted">
              For {audienceLabel(a.audience)}
            </Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
