import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';
import { EventCard } from '@/components/event-card';
import { Button, EmptyState, Input, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage, useSession } from '@/features/auth';
import {
  DATE_WINDOWS,
  EVENTS_PAGE_SIZE,
  EVENT_CATEGORIES,
  dateWindowRange,
  searchEvents,
  useCampus,
  type DateWindow,
  type EventSort,
} from '@/features/events';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Spec §19: discover, search, filter and browse categories. */
export default function EventsScreen() {
  const { spacing } = useTheme();
  const { status, devPreview } = useSession();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const [window, setWindow] = useState<DateWindow>('upcoming');
  const [category, setCategory] = useState<string | null>(null);
  const [sort, setSort] = useState<EventSort>('soonest');
  const [more, setMore] = useState<{ key: string; rows: Event[]; done: boolean }>({
    key: '',
    rows: [],
    done: false,
  });
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const signedIn = status === 'signed_in' && campus.profile !== null;
  const key = `${query}|${window}|${category ?? ''}|${sort}|${campus.timeZone}`;
  const first = useQuery(
    signedIn ? `events:${key}` : null,
    () =>
      searchEvents({
        query: query.length >= 2 ? query : undefined,
        category,
        sort,
        ...dateWindowRange(window, campus.timeZone),
      }),
    'We couldn’t load events. Check your connection and try again.',
    { keepPrevious: true },
  );

  if (devPreview && status !== 'signed_in') {
    return (
      <Screen>
        <Text variant="title">Events</Text>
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

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await searchEvents({
        query: query.length >= 2 ? query : undefined,
        category,
        sort,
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

  return (
    <Screen refreshing={false} onRefresh={first.reload} keyboardAware>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Text variant="title" style={{ flex: 1 }}>
          Events
        </Text>
        <Button
          label="Your events"
          variant="ghost"
          size="md"
          fullWidth={false}
          onPress={() => router.push('/events/mine')}
        />
      </View>
      {permissions.has('events.create') ? (
        <Button label="Create event" onPress={() => router.push('/events/new')} />
      ) : null}
      <Input
        label="Search events"
        value={text}
        onChangeText={setText}
        placeholder="Title, place or host"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={chipRow}>
        {DATE_WINDOWS.map((w) => (
          <Chip
            key={w.value}
            role="radio"
            label={w.label}
            selected={window === w.value}
            onPress={() => setWindow(w.value)}
          />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={chipRow}>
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
      <View style={{ flexDirection: 'row', gap: spacing.sm }} accessibilityLabel="Sort">
        <Chip
          role="radio"
          label="Soonest"
          selected={sort === 'soonest'}
          onPress={() => setSort('soonest')}
        />
        <Chip
          role="radio"
          label="Most popular"
          selected={sort === 'popular'}
          onPress={() => setSort('popular')}
        />
      </View>

      {!signedIn || first.status === 'loading' || first.status === 'idle' ? (
        <LoadingState message="Finding events…" />
      ) : first.status === 'error' ? (
        <Notice tone="error" message={first.message} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title="No events found"
          message={
            query || category || window !== 'upcoming'
              ? 'Try a different search or filter.'
              : 'Nothing is scheduled at your university yet. Check back soon.'
          }
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {rows.map((e) => (
            <EventCard key={e.id} event={e} timeZone={campus.timeZone} />
          ))}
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
