import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import {
  NextDoorHeader,
  DistanceLine,
  NextDoorEventCard,
  UniversityAvatar,
} from '@/components/next-door/parts';
import { LocationMapPreview } from '@/components/maps';
import { useNextDoorLikes } from '@/components/next-door/use-like';
import { EmptyState, ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { useCampus } from '@/features/events';
import { listNearbyEvents, listNearbyUniversities } from '@/features/next-door';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load(id: string) {
  const [schools, events] = await Promise.all([listNearbyUniversities(), listNearbyEvents(id)]);
  return { school: schools.find((s) => s.id === id) ?? null, events };
}

/** A neighboring university and its upcoming events (shared Get Active events + admin listings). */
export default function NearbyUniversityScreen() {
  const { colors, spacing, radius } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const data = useQuery(
    id ? `next-door-school:${id}` : null,
    () => load(id ?? ''),
    'We couldn’t load this university.',
    {
      keepPrevious: true,
    },
  );
  const likes = useNextDoorLikes(campus.profile?.id ?? null);

  if (data.status === 'idle' || data.status === 'loading')
    return (
      <Screen header={<NextDoorHeader title="" />}>
        <LoadingState />
      </Screen>
    );
  if (data.status === 'error')
    return (
      <Screen header={<NextDoorHeader title="Next Door" />}>
        <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
      </Screen>
    );
  const { school, events } = data.data;
  if (!school)
    return (
      <Screen header={<NextDoorHeader title="Next Door" />}>
        <EmptyState
          icon="school-outline"
          title="University not found"
          message="It may have been removed from your school’s Next Door."
        />
      </Screen>
    );

  const place = [school.city, school.state].filter(Boolean).join(', ');
  return (
    <Screen
      header={<NextDoorHeader title={school.name} />}
      refreshing={false}
      onRefresh={data.reload}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          padding: spacing.lg,
          borderRadius: radius.lg,
          backgroundColor: colors.card,
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        <UniversityAvatar name={school.name} size={56} />
        <View style={{ flex: 1, gap: spacing.xxs }}>
          <Text variant="subheading">{school.name}</Text>
          {place ? (
            <Text variant="caption" color="textMuted">
              {place}
            </Text>
          ) : null}
          <DistanceLine miles={school.distance_miles} events={events.length} />
        </View>
      </View>
      {Number.isFinite(school.latitude) && Number.isFinite(school.longitude) ? (
        <LocationMapPreview
          testID="next-door-school-map"
          point={{ latitude: school.latitude, longitude: school.longitude }}
          label={school.name}
          subtitle={place || undefined}
          height={165}
        />
      ) : null}
      <Text variant="heading">Upcoming Events</Text>
      {likes.error ? <Notice tone="error" message={likes.error} /> : null}
      {events.length ? (
        events.map((ev) => (
          <NextDoorEventCard
            key={`${ev.kind}:${ev.id}`}
            event={likes.apply(ev)}
            canLike={permissions.has('posts.interact')}
            onToggleLike={(e) => void likes.toggle(e)}
          />
        ))
      ) : (
        <EmptyState
          icon="calendar-outline"
          title="No upcoming events"
          message={
            school.on_get_active
              ? `When ${school.name} shares public events with other campuses, they’ll show up here.`
              : `When your University Admins add events from ${school.name}, they’ll show up here.`
          }
        />
      )}
    </Screen>
  );
}
