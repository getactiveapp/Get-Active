import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Chip } from '@/components/chip';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Screen,
  Text,
} from '@/components/ui';
import { EVENT_PAGE_SIZE, listUniversityEvents, type EventScope } from '@/features/admin';
import { formatEventWhen, useCampus } from '@/features/events';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AdminEventRow } from '@/types/database';

const SCOPES: { key: EventScope; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

/** Spec §10/§15/§42 "Events": every event at the school with counts only (no attendee names). */
export default function AdminEventsScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const [scope, setScope] = useState<EventScope>('upcoming');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState(1);
  const data = useQuery(
    `admin-events:${scope}:${query}:${pages}`,
    async () => {
      const all: AdminEventRow[] = [];
      for (let p = 0; p < pages; p++)
        all.push(...(await listUniversityEvents(scope, query, p * EVENT_PAGE_SIZE)));
      return all;
    },
    'We couldn’t load events.',
    { keepPrevious: true },
  );
  const total = data.status === 'ready' ? (data.data[0]?.total_count ?? 0) : 0;

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload} keyboardAware>
      <Input
        label="Search events"
        value={search}
        onChangeText={setSearch}
        returnKeyType="search"
        onSubmitEditing={() => {
          setPages(1);
          setQuery(search);
        }}
      />
      <View style={{ flexDirection: 'row', gap: spacing.xs }}>
        {SCOPES.map((s) => (
          <Chip
            key={s.key}
            role="radio"
            label={s.label}
            selected={s.key === scope}
            onPress={() => {
              setScope(s.key);
              setPages(1);
            }}
          />
        ))}
      </View>
      {data.status === 'idle' || data.status === 'loading' || campus.loading ? (
        <LoadingState />
      ) : data.status === 'error' ? (
        <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
      ) : data.data.length === 0 ? (
        <EmptyState icon="calendar-outline" title="No events here" />
      ) : (
        <>
          <Text variant="caption" color="textMuted">
            {total} events
          </Text>
          {data.data.map((e) => (
            <EventRow key={e.id} e={e} timeZone={campus.timeZone} />
          ))}
          {data.data.length < total ? (
            <Button label="Show more" variant="outline" onPress={() => setPages((p) => p + 1)} />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function EventRow({ e, timeZone }: { e: AdminEventRow; timeZone: string }) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={e.title}
      onPress={() => router.push(`/events/${e.id}`)}
      style={({ pressed }) => ({
        gap: spacing.xs,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        {e.featured ? <Badge label="Featured" tone="brand" /> : null}
        {e.status === 'cancelled' ? <Badge label="Cancelled" tone="orange" /> : null}
        {e.has_check_in_area ? null : <Badge label="No check-in area" tone="yellow" />}
      </View>
      <Text variant="bodyStrong">{e.title}</Text>
      <Text variant="caption" color="textMuted">
        {formatEventWhen(e.starts_at, e.ends_at, timeZone)}
      </Text>
      <Text variant="caption" color="textMuted">
        {e.organization_name || e.host_name}
        {e.location_name ? ` · ${e.location_name}` : ''}
      </Text>
      <Text variant="caption">
        {e.registrations} going{e.capacity ? ` of ${e.capacity}` : ''} · {e.check_ins} checked in
        {e.pending_check_ins ? ` · ${e.pending_check_ins} waiting for review` : ''}
        {e.removed_check_ins ? ` · ${e.removed_check_ins} removed` : ''}
      </Text>
    </Pressable>
  );
}
