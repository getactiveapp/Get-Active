import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { HypeManLogo } from '@/components/hype-man-logo';
import { EventImage } from '@/components/event-image';
import { OrgLogo } from '@/components/org-logo';
import {
  Button,
  Card,
  EmptyState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { SEARCH_MIN_LENGTH, SEARCH_PAGE_SIZE, searchCampus } from '@/features/search';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { SearchResult } from '@/types/database';

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/**
 * One-tap way to ask HYPE MAN from Search. With a typed query it carries that exact text to
 * HYPE MAN, which pre-fills its question box; with an empty query it just opens HYPE MAN.
 */
function AskHypeManRow({ query }: { query: string }) {
  const { colors, radius, spacing } = useTheme();
  const q = query.trim();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={q ? `Ask HYPE MAN about “${q}”` : 'Ask HYPE MAN'}
      onPress={() =>
        router.push(q ? { pathname: '/hype-man', params: { initialPrompt: q } } : '/hype-man')
      }
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingVertical: spacing.sm,
        paddingHorizontal: spacing.md,
        borderRadius: radius.lg,
        backgroundColor: colors.primary,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <HypeManLogo size={36} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" style={{ color: colors.onPrimary }}>
          Ask HYPE MAN
        </Text>
        <Text numberOfLines={2} style={{ color: colors.onPrimary }}>
          {q ? `Ask about “${q}”` : 'Ask about events, organizations and campus life'}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.onPrimary} />
    </Pressable>
  );
}

/** Spec §33: events, Active Members, organizations, posts and The Yard listings. */
export default function SearchScreen() {
  const { spacing, colors } = useTheme();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const first = useQuery(
    query.length >= SEARCH_MIN_LENGTH ? `search:${query}` : null,
    () => searchCampus(query, 0),
    'Search isn’t available right now. Try again.',
  );
  const [more, setMore] = useState<{ query: string; rows: SearchResult[]; done: boolean }>({
    query: '',
    rows: [],
    done: false,
  });
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const extra = more.query === query ? more : { rows: [], done: false };
  const rows = first.status === 'ready' ? [...first.data, ...extra.rows] : [];
  const canLoadMore =
    first.status === 'ready' && !extra.done && first.data.length === SEARCH_PAGE_SIZE;

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await searchCampus(query, rows.length);
      setMore({ query, rows: [...extra.rows, ...next], done: next.length < SEARCH_PAGE_SIZE });
    } catch (e) {
      logger.warn('Search load more failed', e);
      setMoreError(authErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Input
        label="Search your campus"
        value={text}
        onChangeText={setText}
        placeholder="Search campus or ask HYPE MAN..."
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      <AskHypeManRow query={text} />
      {query.length < SEARCH_MIN_LENGTH ? (
        <Text color="textMuted">
          Search upcoming events, Active Members, organizations, posts and The Yard listings at your
          university.
        </Text>
      ) : first.status === 'loading' || first.status === 'idle' ? (
        <LoadingState message="Searching…" />
      ) : first.status === 'error' ? (
        <Notice tone="error" message={first.message} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="search-outline"
          accent="blue"
          title="No matches"
          message={`Nothing at your campus matches “${query}”.`}
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {rows.map((r) => (
            <Card
              key={`${r.kind}:${r.id}`}
              onPress={() =>
                router.push(
                  r.kind === 'event'
                    ? `/events/${r.id}`
                    : r.kind === 'organization'
                      ? `/organizations/${r.id}`
                      : r.kind === 'post'
                        ? `/posts/${r.id}`
                        : r.kind === 'yard_listing'
                          ? `/yard/${r.id}`
                          : `/members/${r.id}`,
                )
              }
              accessibilityLabel={`${r.title}, ${r.subtitle}`}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                {r.kind === 'event' ? (
                  <EventImage
                    path={r.avatar_path}
                    category=""
                    title={r.title}
                    width={44}
                    height={44}
                  />
                ) : r.kind === 'organization' ? (
                  <OrgLogo path={r.avatar_path} name={r.title} size={44} />
                ) : r.kind === 'post' || r.kind === 'yard_listing' ? (
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.surfaceAlt,
                    }}
                  >
                    <Ionicons
                      name={
                        r.kind === 'post' ? 'chatbubble-ellipses-outline' : 'storefront-outline'
                      }
                      size={22}
                      color={colors.primary}
                    />
                  </View>
                ) : (
                  <Avatar path={r.avatar_path} name={r.title} size={44} />
                )}
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{r.title}</Text>
                  <Text color="textMuted">{r.subtitle}</Text>
                </View>
              </View>
            </Card>
          ))}
          {moreError ? <Notice tone="error" message={moreError} /> : null}
          {canLoadMore ? (
            <Button
              label="More results"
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
