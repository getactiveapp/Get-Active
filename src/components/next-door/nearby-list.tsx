import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { Button, EmptyState, LoadingState, Notice, Text } from '@/components/ui';
import { listNearbyUniversities } from '@/features/next-door';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

import { NearbyUniversityCard } from './parts';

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
  const { colors, spacing, radius } = useTheme();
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
        <Text variant="heading">Nearby Universities</Text>
        <Text color="textMuted">Discover events at neighboring campuses</Text>
      </View>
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
              <Text align="center" color="textMuted">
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
