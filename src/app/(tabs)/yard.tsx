import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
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
import { YardListingCard } from '@/components/yard/listing-card';
import { usePermissions } from '@/features/rbac';
import {
  EXCHANGE_LABELS,
  KIND_LABELS,
  SORTS,
  YARD_PAGE_SIZE,
  browseListings,
  listCategories,
  useReloadOnFocus,
  yardErrorMessage,
  type YardSort,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useNow } from '@/lib/use-now';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';
import type { YardBrowseRow, YardExchangeType, YardListingKind } from '@/types/database';

/** Labeled shortcut to a Yard page, so first-time users can read where each one goes. */
function YardShortcut({
  icon,
  label,
  accessibilityLabel,
  hint,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  accessibilityLabel?: string;
  hint?: string;
  onPress: () => void;
}) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: minTouchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        paddingHorizontal: spacing.md,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.brand} />
      <Text variant="bodyStrong">{label}</Text>
    </Pressable>
  );
}

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const EXCHANGES: readonly YardExchangeType[] = [
  'sell',
  'trade',
  'service_exchange',
  'free',
  'auction',
];

/** Spec §34–41: The Yard, the campus marketplace. Browse, search, filter and sort. */
export default function YardScreen() {
  const { spacing } = useTheme();
  const { columns } = useResponsive();
  const { permissions, status } = usePermissions();
  const now = useNow().getTime();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const [kind, setKind] = useState<YardListingKind | null>(null);
  const [exchange, setExchange] = useState<YardExchangeType | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [sort, setSort] = useState<YardSort>('newest');
  const [showFilters, setShowFilters] = useState(false);
  const canView = permissions.has('yard.view');
  const canList = permissions.has('yard.list');
  const canModerate = permissions.has('yard.moderate') || permissions.has('moderation.manage');

  const categories = useQuery(
    canView ? 'yard-categories' : null,
    listCategories,
    'We couldn’t load categories.',
  );
  const filterKey = JSON.stringify({ query, kind, exchange, categoryId, sort });
  const first = useQuery(
    canView ? `yard:${filterKey}` : null,
    () => browseListings({ query, kind, exchangeType: exchange, categoryId, sort }),
    'We couldn’t load The Yard. Try again.',
    { keepPrevious: true },
  );
  useReloadOnFocus(first.reload);
  const [more, setMore] = useState<{ key: string; rows: YardBrowseRow[]; done: boolean }>({
    key: '',
    rows: [],
    done: false,
  });
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const extra = more.key === filterKey ? more : { rows: [], done: false };
  const rows = first.status === 'ready' ? [...first.data, ...extra.rows] : [];
  const canLoadMore =
    first.status === 'ready' && !extra.done && first.data.length === YARD_PAGE_SIZE;

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await browseListings({
        query,
        kind,
        exchangeType: exchange,
        categoryId,
        sort,
        offset: rows.length,
      });
      setMore({
        key: filterKey,
        rows: [...extra.rows, ...next],
        done: next.length < YARD_PAGE_SIZE,
      });
    } catch (e) {
      logger.warn('Yard load more failed', e);
      setMoreError(yardErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  const visibleCategories =
    categories.status === 'ready'
      ? categories.data.filter((c) => (kind ? c.kind === kind : true))
      : [];
  const exchanges = EXCHANGES.filter((x) => !(kind === 'item' && x === 'service_exchange'));
  const activeFilters = [kind, exchange, categoryId].filter(Boolean).length;
  const chipRow = { flexDirection: 'row' as const, gap: spacing.sm, paddingRight: spacing.lg };

  return (
    <Screen
      inTabBar
      refreshing={false}
      onRefresh={first.reload}
      header={
        <View style={{ gap: spacing.sm }}>
          <Text variant="title">The Yard</Text>
          {canView ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {canList ? (
                <YardShortcut
                  icon="pricetags-outline"
                  label="My Yard"
                  hint="Your listings, offers and bids"
                  onPress={() => router.push('/yard/mine')}
                />
              ) : null}
              <YardShortcut
                icon="location-outline"
                label="Meetup spots"
                accessibilityLabel="Campus meetup spots"
                hint="See the on-campus places where meetups happen"
                onPress={() => router.push('/yard/spots')}
              />
              {canModerate ? (
                <YardShortcut
                  icon="shield-checkmark-outline"
                  label="Review queue"
                  accessibilityLabel="Yard review queue"
                  hint="Review reported listings"
                  onPress={() => router.push('/yard/review')}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      }
    >
      {status === 'loading' || status === 'idle' ? (
        <LoadingState />
      ) : !canView ? (
        <EmptyState
          icon="storefront-outline"
          accent="orange"
          title="The Yard opens after verification"
          message="Verified students, Faculty, Staff, Alumni and University Admins can buy, sell, trade and give away items and services on their campus."
        />
      ) : (
        <>
          <Notice
            tone="brand"
            title="Meet in person. No payments in the app."
            message="Prices are listed prices. Pay and swap face to face at a meetup spot on campus. Every meetup happens on campus. Get Active doesn’t process payments or hold money."
          />
          {canList ? <Button label="New listing" onPress={() => router.push('/yard/new')} /> : null}
          <Input
            label="Search The Yard"
            value={text}
            onChangeText={setText}
            placeholder="Textbooks, haircuts, furniture…"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
            <View style={chipRow}>
              <Chip
                label={activeFilters ? `Filters (${activeFilters})` : 'Filters'}
                selected={showFilters}
                onPress={() => setShowFilters((s) => !s)}
              />
              {SORTS.map((s) => (
                <Chip
                  key={s.value}
                  role="radio"
                  label={s.label}
                  selected={sort === s.value}
                  onPress={() => setSort(s.value)}
                />
              ))}
            </View>
          </ScrollView>
          {showFilters ? (
            <View style={{ gap: spacing.sm }}>
              <Text variant="label">Type</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Chip
                  role="radio"
                  label="All"
                  selected={kind === null}
                  onPress={() => {
                    setKind(null);
                    setCategoryId(null);
                  }}
                />
                {(['item', 'service'] as const).map((k) => (
                  <Chip
                    key={k}
                    role="radio"
                    label={`${KIND_LABELS[k]}s`}
                    selected={kind === k}
                    onPress={() => {
                      setKind(k);
                      setCategoryId(null);
                      if (k === 'item' && exchange === 'service_exchange') setExchange(null);
                    }}
                  />
                ))}
              </View>
              <Text variant="label">Exchange</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Chip
                  role="radio"
                  label="Any"
                  selected={exchange === null}
                  onPress={() => setExchange(null)}
                />
                {exchanges.map((x) => (
                  <Chip
                    key={x}
                    role="radio"
                    label={EXCHANGE_LABELS[x]}
                    selected={exchange === x}
                    onPress={() => setExchange(x)}
                  />
                ))}
              </View>
              <Text variant="label">Category</Text>
              {categories.status === 'error' ? (
                <Notice tone="error" message={categories.message} />
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  <Chip
                    role="radio"
                    label="All"
                    selected={categoryId === null}
                    onPress={() => setCategoryId(null)}
                  />
                  {visibleCategories.map((c) => (
                    <Chip
                      key={c.id}
                      role="radio"
                      label={c.name}
                      selected={categoryId === c.id}
                      onPress={() => setCategoryId(c.id)}
                    />
                  ))}
                </View>
              )}
            </View>
          ) : null}
          {first.status === 'loading' || first.status === 'idle' ? (
            <LoadingState message="Loading The Yard…" />
          ) : first.status === 'error' ? (
            <Notice tone="error" message={first.message} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon="storefront-outline"
              accent="orange"
              title={query || activeFilters ? 'No matches' : 'No listings yet'}
              message={
                query || activeFilters
                  ? 'Nothing in The Yard matches. Try fewer filters.'
                  : 'Be the first to list something for your campus.'
              }
              action={
                canList && !(query || activeFilters)
                  ? { label: 'New listing', onPress: () => router.push('/yard/new') }
                  : undefined
              }
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              <ResponsiveGrid columns={columns('cards')} gap={spacing.sm}>
                {rows.map((r) => (
                  <YardListingCard
                    key={r.id}
                    listing={r}
                    now={now}
                    onPress={() => router.push(`/yard/${r.id}`)}
                  />
                ))}
              </ResponsiveGrid>
              {moreError ? <Notice tone="error" message={moreError} /> : null}
              {canLoadMore ? (
                <Button
                  label="Show more"
                  variant="outline"
                  loading={loadingMore}
                  onPress={() => void loadMore()}
                />
              ) : null}
            </View>
          )}
        </>
      )}
    </Screen>
  );
}
