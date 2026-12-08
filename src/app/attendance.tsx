import { router } from 'expo-router';
import { View } from 'react-native';

import { AutoCheckInCard } from '@/components/auto-check-in-card';
import { Badge, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { listMyAttendance } from '@/features/attendance';
import { formatEventDay, formatEventTime, useCampus } from '@/features/events';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Your attendance history (spec §22). */
export default function AttendanceHistoryScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const userId = campus.profile?.id ?? null;
  const data = useQuery(
    userId ? `attendance:${userId}` : null,
    () => listMyAttendance(userId ?? ''),
    'We couldn’t load your attendance.',
    { keepPrevious: true },
  );

  if (campus.loading || data.status === 'loading' || data.status === 'idle')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const rows = data.data;
  const tz = campus.timeZone;
  const verified = rows.filter((r) => r.status === 'verified').length;

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <AutoCheckInCard />
      {rows.length === 0 ? (
        <EmptyState
          icon="location-outline"
          title="No check-ins yet"
          message="Tap I’m Going on an event, then I’m Here when you arrive. Your check-ins show up here."
          action={{ label: 'Browse events', onPress: () => router.push('/events') }}
        />
      ) : (
        <Text variant="bodyStrong">
          {verified} {verified === 1 ? 'event' : 'events'} attended
        </Text>
      )}
      {rows.map((r) => {
        const at = new Date(r.checked_in_at);
        return (
          <Card
            key={r.id}
            onPress={r.event ? () => router.push(`/events/${r.event_id}`) : undefined}
            accessibilityLabel={`${r.event?.title ?? 'Event'}, checked in ${formatEventDay(at, tz)}`}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <Text variant="bodyStrong">{r.event?.title ?? 'Event no longer available'}</Text>
                <Text variant="caption" color="textMuted">
                  {formatEventDay(at, tz)} at {formatEventTime(at, tz)}
                  {r.event ? ` · ${r.event.location_name}` : ''}
                </Text>
                {r.status === 'pending' ? (
                  <Text variant="caption" color="textMuted">
                    Waiting for a University Admin to confirm.
                  </Text>
                ) : null}
                {r.status === 'revoked' && r.revoke_reason ? (
                  <Text variant="caption" color="textMuted">
                    Removed: {r.revoke_reason}
                  </Text>
                ) : null}
              </View>
              <Badge
                label={
                  r.status === 'verified'
                    ? 'Verified'
                    : r.status === 'pending'
                      ? 'Pending'
                      : 'Removed'
                }
                tone={
                  r.status === 'verified' ? 'green' : r.status === 'pending' ? 'yellow' : 'neutral'
                }
              />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}
