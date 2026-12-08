import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { Button, EmptyState, LoadingState, Notice, Text } from '@/components/ui';
import { listNearbyUniversities } from '@/features/next-door';
import { useQuery } from '@/lib/use-query';
import { palette, useTheme } from '@/theme';

import { DARK_CARD, NearbyUniversityCard } from './parts';

/**
 * Next Door: events at neighboring universities, sorted by distance between the two campuses.
 * The list and counts come from next_door_universities(); nothing here is made up client-side.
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
  const { spacing, radius } = useTheme();
  const [query, setQuery] = useState('');
  const list = useQuery(
    `next-door:${refreshKey}`,
    listNearbyUniversities,
    'We couldn’t load nearby universities. Pull to try again.',
    { keepPrevious: true },
  );
  const q = searchOpen ? query.trim().toLowerCase() : '';

  return (
    <View style={{ gap: spacing.md }}>
      <View style={{ gap: spacing.xxs }}>
        <Text variant="heading" style={{ color: palette.neutral[0] }}>
          Nearby Universities
        </Text>
        <Text style={{ color: palette.neutral[400] }}>Discover events at neighboring campuses</Text>
      </View>
      {searchOpen ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: radius.md,
            backgroundColor: DARK_CARD,
          }}
        >
          <Ionicons name="search" size={18} color={palette.neutral[400]} />
          <TextInput
            accessibilityLabel="Search nearby universities"
            value={query}
            onChangeText={setQuery}
            autoFocus
            placeholder="Search by school or city"
            placeholderTextColor={palette.neutral[500]}
            style={{ flex: 1, minHeight: 44, color: palette.neutral[0], fontSize: 16 }}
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
          if (!list.data.length)
            return (
              <EmptyState
                icon="school-outline"
                title="No nearby universities yet"
                message={
                  canManage
                    ? 'Add the schools around your campus so students can find their events.'
                    : 'Your University Admins haven’t added neighboring schools yet.'
                }
              />
            );
          if (!shown.length)
            return (
              <Text align="center" style={{ color: palette.neutral[400] }}>
                No schools match “{query.trim()}”.
              </Text>
            );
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
