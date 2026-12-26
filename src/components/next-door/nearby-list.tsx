import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';

import { Chip } from '@/components/chip';
import { CampusMapView } from '@/components/maps';
import { Button, EmptyState, LoadingState, Notice, Text } from '@/components/ui';
import { useCampus } from '@/features/events';
import {
  countLabel,
  distanceLabel,
  listNearbyUniversities,
  NEXT_DOOR_FILTERS,
  type NextDoorRadius,
  radiusLabel,
} from '@/features/next-door';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

import { NearbyUniversityCard } from './parts';

type NextDoorViewMode = 'list' | 'map';

/**
 * Next Door: events at neighboring universities, sorted by distance between the two campuses.
 * Members can browse participating schools in the existing list or interactively on a native map.
 */
export function NearbyUniversitiesList({
  refreshKey,
  searchOpen,
  canManage,
}: {
  refreshKey: number;
  searchOpen: boolean;
  canManage: boolean;
}) {
  const { colors, spacing, radius } = useTheme();
  const campus = useCampus();
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<NextDoorViewMode>('list');
  // Everyone starts on All schools; the database applies the distance filter.
  const [miles, setMiles] = useState<NextDoorRadius>(null);
  const list = useQuery(
    `next-door:${miles ?? 'all'}:${refreshKey}`,
    () => listNearbyUniversities(miles),
    'We couldn’t load nearby universities. Pull to try again.',
    { keepPrevious: true },
  );
  const q = searchOpen ? query.trim().toLowerCase() : '';

  const homeCampus =
    campus.university?.latitude != null && campus.university?.longitude != null
      ? {
          latitude: Number(campus.university.latitude),
          longitude: Number(campus.university.longitude),
          name: campus.university.name,
        }
      : null;

  return (
    <View style={{ gap: spacing.md }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.sm,
        }}
      >
        <View style={{ gap: spacing.xxs, flex: 1 }}>
          <Text variant="heading">Nearby Universities</Text>
          <Text color="textMuted">Discover events at other campuses</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          <Chip
            role="radio"
            label="List"
            selected={viewMode === 'list'}
            onPress={() => setViewMode('list')}
          />
          <Chip
            role="radio"
            label="Map"
            selected={viewMode === 'map'}
            onPress={() => setViewMode('map')}
          />
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, paddingRight: spacing.lg }}>
          {NEXT_DOOR_FILTERS.map((f) => (
            <Chip
              key={f.label}
              role="radio"
              label={f.label}
              selected={miles === f.value}
              onPress={() => setMiles(f.value)}
            />
          ))}
        </View>
      </ScrollView>

      {searchOpen ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: radius.md,
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Ionicons name="search" size={18} color={colors.textMuted} />
          <TextInput
            accessibilityLabel="Search nearby universities"
            value={query}
            onChangeText={setQuery}
            autoFocus
            placeholder="Search by school or city"
            placeholderTextColor={colors.textMuted}
            style={{ flex: 1, minHeight: 44, color: colors.text, fontSize: 16 }}
          />
        </View>
      ) : null}

      {list.status === 'idle' || list.status === 'loading' ? (
        <LoadingState />
      ) : list.status === 'error' ? (
        <Notice tone="error" message={list.message} />
      ) : (
        (() => {
          const shown = list.data.filter(
            (s) =>
              !q ||
              s.name.toLowerCase().includes(q) ||
              (s.city ?? '').toLowerCase().includes(q) ||
              (s.state ?? '').toLowerCase().includes(q),
          );
          if (!list.data.length && miles !== null)
            return (
              <EmptyState
                icon="school-outline"
                title={`No schools ${radiusLabel(miles).toLowerCase()}`}
                message="Try a larger distance or show all schools."
                action={{ label: 'Show all schools', onPress: () => setMiles(null) }}
              />
            );
          if (!list.data.length)
            return (
              <EmptyState
                icon="school-outline"
                title="No other universities yet"
                message={
                  canManage
                    ? 'Add the schools around your campus so members can find their events.'
                    : 'No other schools are on Get Active near you yet, and your University Admins haven’t added any.'
                }
              />
            );
          if (!shown.length)
            return (
              <Text align="center" color="textMuted">
                No schools match “{query.trim()}”.
              </Text>
            );

          if (viewMode === 'map') {
            return (
              <CampusMapView
                testID="next-door-map"
                homeCampus={homeCampus}
                items={shown.map((s) => {
                  const place = [s.city, s.state].filter(Boolean).join(', ');
                  const dist = distanceLabel(s.distance_miles);
                  const meta = [dist, countLabel(s.event_count, 'event', 'events')]
                    .filter(Boolean)
                    .join(' · ');
                  return {
                    id: s.id,
                    title: s.name,
                    subtitle: place || null,
                    meta: meta || null,
                    badge: s.on_get_active ? 'On Get Active' : null,
                    latitude: s.latitude,
                    longitude: s.longitude,
                    actionLabel: 'View school events',
                    onAction: () => router.push(`/next-door/${s.id}`),
                  };
                })}
              />
            );
          }

          return shown.map((s) => <NearbyUniversityCard key={s.id} school={s} />);
        })()
      )}
      {canManage ? (
        <Button
          label="Manage nearby schools"
          variant="outline"
          onPress={() => router.push('/next-door/manage')}
        />
      ) : null}
    </View>
  );
}
