import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Badge, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { audienceLabel, fetchAnnouncement, formatAnnouncementDate } from '@/features/announcements';
import { useCampus } from '@/features/events';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

export default function AnnouncementScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const timeZone = campus.university?.timezone ?? 'America/New_York';
  const item = useQuery(
    id ? `announcement:${id}` : null,
    () => fetchAnnouncement(id ?? ''),
    'We couldn’t load this announcement.',
  );

  if (item.status === 'idle' || item.status === 'loading') return <LoadingState />;
  if (item.status === 'error') {
    return (
      <ErrorState message={item.message} retry={{ label: 'Try again', onPress: item.reload }} />
    );
  }
  const a = item.data;
  if (!a || a.withdrawn_at) {
    return (
      <EmptyState
        icon="megaphone-outline"
        title="Announcement not available"
        message="It may have been withdrawn by your university."
      />
    );
  }
  return (
    <Screen edges={['left', 'right']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Badge label="Official" tone="brand" />
        <Text variant="caption" color="textMuted">
          {formatAnnouncementDate(a.created_at, timeZone)}
        </Text>
      </View>
      <Text variant="heading">{a.title}</Text>
      <Text>{a.body}</Text>
      <Text variant="caption" color="textMuted">
        {campus.university?.name ?? 'Your university'} · For {audienceLabel(a.audience)}
      </Text>
    </Screen>
  );
}
