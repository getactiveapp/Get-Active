import { router } from 'expo-router';
import { View } from 'react-native';

import { EventCard } from '@/components/event-card';
import { Button, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { eventPhase, listHostedEvents, listMyRegistrations, useCampus } from '@/features/events';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

async function load(userId: string, hosts: boolean) {
  const [going, hosting] = await Promise.all([
    listMyRegistrations(userId),
    hosts ? listHostedEvents(userId) : Promise.resolve([] as Event[]),
  ]);
  return { going, hosting };
}

function Section({
  title,
  events,
  timeZone,
  going,
}: {
  title: string;
  events: Event[];
  timeZone: string;
  going?: boolean;
}) {
  const { spacing } = useTheme();
  if (events.length === 0) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="subheading">{title}</Text>
      {events.map((e) => (
        <EventCard key={e.id} event={e} timeZone={timeZone} going={going} />
      ))}
    </View>
  );
}

export default function MyEventsScreen() {
  const campus = useCampus();
  const { permissions } = usePermissions();
  const hosts = permissions.has('events.create');
  const userId = campus.profile?.id ?? null;
  const data = useQuery(
    userId ? `my-events:${userId}:${hosts}` : null,
    () => load(userId ?? '', hosts),
    'We couldn’t load your events.',
    { keepPrevious: true },
  );

  if (campus.loading || data.status === 'loading' || data.status === 'idle')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { going, hosting } = data.data;
  const byStart = (a: Event, b: Event) => a.starts_at.localeCompare(b.starts_at);
  const upcoming = going.filter((e) => ['upcoming', 'live'].includes(eventPhase(e))).sort(byStart);
  const past = going.filter((e) => !['upcoming', 'live'].includes(eventPhase(e)));
  const tz = campus.timeZone;

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      {going.length === 0 && hosting.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title="No events yet"
          message="Events you register for or tap I’m Going on show up here."
          action={{ label: 'Browse events', onPress: () => router.push('/events') }}
        />
      ) : null}
      <Section title="Going" events={upcoming} timeZone={tz} going />
      <Section title="Hosting" events={hosting} timeZone={tz} />
      <Section title="Past and cancelled" events={past} timeZone={tz} going />
      {hosts ? (
        <Button
          label="Host an event"
          variant="outline"
          onPress={() => router.push('/events/new')}
        />
      ) : null}
    </Screen>
  );
}
