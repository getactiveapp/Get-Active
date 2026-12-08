import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';
import { OrganizationCard } from '@/components/organization-card';
import { Button, EmptyState, Input, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  ORGANIZATIONS_PAGE_SIZE,
  ORGANIZATION_CATEGORIES,
  myOrganizations,
  searchOrganizations,
} from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Organization } from '@/types/database';

type Scope = 'all' | 'following' | 'managing';

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Spec §23, §33: discover organizations and Active Members' activity profiles. */
export default function OrganizationsScreen() {
  const { spacing } = useTheme();
  const { permissions } = usePermissions();
  const canCreate = permissions.has('organizations.manage_own');
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const [scope, setScope] = useState<Scope>('all');
  const [category, setCategory] = useState<string | null>(null);

  const managed = useQuery(
    'my-organizations',
    myOrganizations,
    'We couldn’t load your organizations.',
    {
      keepPrevious: true,
    },
  );
  const managedIds = managed.status === 'ready' ? managed.data.map((o) => o.id) : [];
  const key = `orgs:${scope}:${query}:${category ?? ''}`;
  const first = useQuery(
    key,
    async () => {
      if (scope === 'managing') {
        const mine = await myOrganizations();
        return mine.filter(
          (o) =>
            (!category || o.category === category) &&
            (!query || o.name.toLowerCase().includes(query.toLowerCase())),
        );
      }
      return searchOrganizations({ query, category, following: scope === 'following' });
    },
    'We couldn’t load organizations. Pull to try again.',
    { keepPrevious: true },
  );
  const [more, setMore] = useState<{ key: string; rows: Organization[]; done: boolean }>({
    key: '',
    rows: [],
    done: false,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const extra = more.key === key ? more : { rows: [], done: false };
  const rows = first.status === 'ready' ? [...first.data, ...extra.rows] : [];
  const canLoadMore =
    scope !== 'managing' &&
    first.status === 'ready' &&
    !extra.done &&
    first.data.length === ORGANIZATIONS_PAGE_SIZE;

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await searchOrganizations({
        query,
        category,
        following: scope === 'following',
        offset: rows.length,
      });
      setMore({ key, rows: [...extra.rows, ...next], done: next.length < ORGANIZATIONS_PAGE_SIZE });
    } catch (e) {
      logger.warn('Loading more organizations failed', e);
      setMoreError(authErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  const scopes: { value: Scope; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'following', label: 'Following' },
    ...(canCreate || managedIds.length
      ? [{ value: 'managing' as const, label: 'You manage' }]
      : []),
  ];
  const chipRow = { flexDirection: 'row' as const, gap: spacing.sm, paddingRight: spacing.lg };

  return (
    <Screen
      edges={['left', 'right']}
      keyboardAware
      refreshing={false}
      onRefresh={() => {
        first.reload();
        managed.reload();
      }}
      header={
        <Input
          label="Search organizations"
          value={text}
          onChangeText={setText}
          placeholder="Name or what they do"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
      }
    >
      {canCreate ? (
        <Button label="Create organization" onPress={() => router.push('/organizations/new')} />
      ) : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {scopes.map((s) => (
          <Chip
            key={s.value}
            role="radio"
            label={s.label}
            selected={scope === s.value}
            onPress={() => setScope(s.value)}
          />
        ))}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={chipRow}
      >
        <Chip
          role="radio"
          label="Any type"
          selected={category === null}
          onPress={() => setCategory(null)}
        />
        {ORGANIZATION_CATEGORIES.map((c) => (
          <Chip
            key={c.value}
            role="radio"
            label={c.label}
            selected={category === c.value}
            onPress={() => setCategory(c.value)}
          />
        ))}
      </ScrollView>
      {first.status === 'loading' || first.status === 'idle' ? (
        <LoadingState message="Finding organizations…" />
      ) : first.status === 'error' ? (
        <Notice tone="error" message={first.message} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title={
            scope === 'following'
              ? 'You don’t follow any organizations yet'
              : scope === 'managing'
                ? 'You don’t manage an organization yet'
                : 'No organizations found'
          }
          message={
            query || category
              ? 'Try a different search or type.'
              : scope === 'following'
                ? 'Follow organizations to hear about their new events and posts.'
                : scope === 'managing'
                  ? 'Create one to host events and post as your organization.'
                  : 'Organizations at your university show up here once Active Members set them up.'
          }
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {rows.map((o) => (
            <OrganizationCard key={o.id} org={o} managing={managedIds.includes(o.id)} />
          ))}
          {moreError ? <Notice tone="error" message={moreError} /> : null}
          {canLoadMore ? (
            <Button
              label="More organizations"
              variant="ghost"
              loading={loadingMore}
              onPress={() => void loadMore()}
            />
          ) : null}
        </View>
      )}
      {!canCreate ? (
        <Text variant="caption" color="textMuted">
          Organization profiles are created by approved Active Members and University Admins.
        </Text>
      ) : null}
    </Screen>
  );
}
