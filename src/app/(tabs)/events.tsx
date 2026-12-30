import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';
import { EventCard } from '@/components/event-card';
import { CampusMapView } from '@/components/maps';
import { InterestFilterSheet } from '@/components/interest-filter-sheet';
import {
  Button,
  EmptyState,
  Input,
  LoadingState,
  Notice,
  ResponsiveGrid,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage, useSession } from '@/features/auth';
import {
  EVENTS_PAGE_SIZE,
  EVENT_CATEGORIES,
  dateWindowRange,
  formatEventWhen,
  searchEvents,
  useCampus,
  type DateWindow,
  type EventSort,
} from '@/features/events';
import { loadInterestCatalog, loadMemberInterests } from '@/features/interests';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';
import type { Event } from '@/types/database';

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/**
 * Events is no longer a visible bottom tab (it opens from Home's "All events" link), so the
 * screen carries its own Back button. Falls back to Home when there is no history, e.g. a
 * notification or deep link that opened /events directly.
 */
function BackToHomeButton() {
  const { colors, minTouchTarget } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      accessibilityHint="Go back to Home"
      hitSlop={8}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      style={{
        width: minTouchTarget,
        height: minTouchTarget,
        marginLeft: -12,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name="chevron-back" size={26} color={colors.text} />
    </Pressable>
  );
}

function FilterButton({ count, onPress }: { count: number; onPress: () => void }) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  const active = count > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={active ? `Filter, ${count} active` : 'Filter'}
      accessibilityHint="Filter events by date, sort, view, and your interests"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: minTouchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        paddingHorizontal: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1.5,
        borderColor: active ? colors.brand : colors.border,
        backgroundColor: active ? colors.brandSoft : pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Ionicons name="options-outline" size={20} color={active ? colors.brand : colors.text} />
      <Text variant="bodyStrong" style={active ? { color: colors.brand } : undefined}>
        {active ? `Filter · ${count}` : 'Filter'}
      </Text>
    </Pressable>
  );
}

/** Spec §19: discover, search, filter and browse categories. */
export default function EventsScreen() {
  const { spacing } = useTheme();
  const { columns } = useResponsive();
  const { status, devPreview } = useSession();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const [window, setWindow] = useState<DateWindow>('upcoming');
  const [category, setCategory] = useState<string | null>(null);
  const [sort, setSort] = useState<EventSort>('soonest');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [tags, setTags] = useState<string[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterVersion, setFilterVersion] = useState(0);
  const [more, setMore] = useState<{ key: string; rows: Event[]; done: boolean }>({
    key: '',
    rows: [],
    done: false,
  });
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const signedIn = status === 'signed_in' && campus.profile !== null;
  const userId = campus.profile?.id ?? null;
  const key = `${query}|${window}|${category ?? ''}|${sort}|${tags.join(',')}|${campus.timeZone}`;
  const first = useQuery(
    signedIn ? `events:${key}` : null,
    () =>
      searchEvents({
        query: query.length >= 2 ? query : undefined,
        category,
        sort,
        tags,
        ...dateWindowRange(window, campus.timeZone),
      }),
    'We couldn’t load events. Check your connection and try again.',
    { keepPrevious: true },
  );
  // Loaded when the sheet opens, so edits made on the Interests screen show up.
  const myInterests = useQuery(
    filterOpen && userId ? `my-interests:${userId}:${filterVersion}` : null,
    async () => {
      const [catalog, mine] = await Promise.all([
        loadInterestCatalog(),
        loadMemberInterests(userId ?? ''),
      ]);
      return catalog.filter((i) => mine.includes(i.key));
    },
    'We couldn’t load your interests.',
  );

  if (devPreview && status !== 'signed_in') {
    return (
      <Screen inTabBar maxWidth="wide">
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <BackToHomeButton />
          <Text variant="title">Events</Text>
        </View>
        <EmptyState
          icon="calendar-outline"
          title="Sign in to see events"
          message="Events come from your university, so this preview has none."
        />
      </Screen>
    );
  }

  const extra = more.key === key ? more : { rows: [], done: false };
  const rows = first.status === 'ready' ? [...first.data, ...extra.rows] : [];
  const canLoadMore =
    first.status === 'ready' && !extra.done && first.data.length === EVENTS_PAGE_SIZE;
  const activeFilterCount =
    tags.length +
    (window !== 'upcoming' ? 1 : 0) +
    (sort !== 'soonest' ? 1 : 0) +
    (viewMode !== 'list' ? 1 : 0);

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await searchEvents({
        query: query.length >= 2 ? query : undefined,
        category,
        sort,
        tags,
        offset: rows.length,
        ...dateWindowRange(window, campus.timeZone),
      });
      setMore({ key, rows: [...extra.rows, ...next], done: next.length < EVENTS_PAGE_SIZE });
    } catch (e) {
      logger.warn('Loading more events failed', e);
      setMoreError(authErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  const chipRow = { flexDirection: 'row' as const, gap: spacing.sm, paddingRight: spacing.lg };

  const header = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <BackToHomeButton />
        <Text variant="title" style={{ flex: 1 }}>
          Events
        </Text>
        <Button
          label="Organizations"
          variant="ghost"
          size="md"
          fullWidth={false}
          onPress={() => router.push('/organizations')}
        />
        <Button
          label="Your events"
          variant="ghost"
          size="md"
          fullWidth={false}
          onPress={() => router.push('/events/mine')}
        />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Input
            label="Search events"
            value={text}
            onChangeText={setText}
            placeholder="Title, place or host"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
        </View>
        <FilterButton
          count={activeFilterCount}
          onPress={() => {
            setFilterVersion((v) => v + 1);
            setFilterOpen(true);
          }}
        />
      </View>
    </>
  );

  return (
    <Screen
      inTabBar
      maxWidth="wide"
      header={header}
      refreshing={false}
      onRefresh={first.reload}
      keyboardAware
      overlay={
        <InterestFilterSheet
          visible={filterOpen}
          interests={myInterests.status === 'ready' ? myInterests.data : null}
          error={myInterests.status === 'error' ? myInterests.message : null}
          selected={tags}
          onChange={setTags}
          onClose={() => setFilterOpen(false)}
          onEditInterests={() => {
            setFilterOpen(false);
            router.push('/interests');
          }}
          moreFilters={{
            dateWindow: window,
            onDateWindowChange: setWindow,
            sort,
            onSortChange: setSort,
            viewMode,
            onViewModeChange: setViewMode,
            onResetAll: () => {
              setWindow('upcoming');
              setSort('soonest');
              setViewMode('list');
            },
          }}
        />
      }
    >
      {permissions.has('events.create') ? (
        <Button label="Host an event" onPress={() => router.push('/events/new')} />
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        // Don't stretch when the results below are short (the screen content grows).
        style={{ flexGrow: 0 }}
        contentContainerStyle={chipRow}
      >
        <Chip
          role="radio"
          label="All"
          selected={category === null}
          onPress={() => setCategory(null)}
        />
        {EVENT_CATEGORIES.map((c) => (
          <Chip
            key={c.value}
            role="radio"
            label={c.label}
            selected={category === c.value}
            onPress={() => setCategory(c.value)}
          />
        ))}
      </ScrollView>

      {!signedIn || first.status === 'loading' || first.status === 'idle' ? (
        <LoadingState message="Finding events…" />
      ) : first.status === 'error' ? (
        <Notice tone="error" message={first.message} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title="No events found"
          message={
            query || category || tags.length || window !== 'upcoming'
              ? 'Try a different search or filter.'
              : 'Nothing is scheduled at your university yet. Check back soon.'
          }
        />
      ) : viewMode === 'map' ? (
        (() => {
          const pinned = rows.filter(
            (e) => e.location_latitude != null && e.location_longitude != null,
          );
          const homeCampus =
            campus.university?.latitude != null && campus.university?.longitude != null
              ? {
                  latitude: Number(campus.university.latitude),
                  longitude: Number(campus.university.longitude),
                  name: campus.university.name,
                }
              : null;
          if (!pinned.length) {
            return (
              <EmptyState
                icon="map-outline"
                title="No event pins yet"
                message="Events with a map pin will show up here. Switch to List to see all events."
                action={{ label: 'View list', onPress: () => setViewMode('list') }}
              />
            );
          }
          return (
            <CampusMapView
              testID="events-map"
              homeCampus={homeCampus}
              items={pinned.map((e) => ({
                id: e.id,
                title: e.title,
                subtitle: [e.location_name, e.location_address].filter(Boolean).join(' · '),
                meta: formatEventWhen(e.starts_at, e.ends_at, campus.timeZone),
                latitude: e.location_latitude as number,
                longitude: e.location_longitude as number,
                actionLabel: 'View event',
                onAction: () => router.push(`/events/${e.id}`),
              }))}
            />
          );
        })()
      ) : (
        <View style={{ gap: spacing.sm }}>
          <ResponsiveGrid columns={columns('cards')} gap={spacing.sm}>
            {rows.map((e) => (
              <EventCard key={e.id} event={e} timeZone={campus.timeZone} />
            ))}
          </ResponsiveGrid>
          {moreError ? <Notice tone="error" message={moreError} /> : null}
          {canLoadMore ? (
            <Button
              label="More events"
              variant="ghost"
              loading={loadingMore}
              onPress={() => void loadMore()}
            />
          ) : null}
        </View>
      )}
    </Screen>
  );
}
