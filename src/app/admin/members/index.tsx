import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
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
import { MEMBER_PAGE_SIZE, STATUS_BADGE, listMembers, type MemberFilters } from '@/features/admin';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AdminMemberRow } from '@/types/database';

const FILTERS: { key: string; label: string; filters: MemberFilters }[] = [
  { key: 'all', label: 'All', filters: {} },
  { key: 'pending', label: 'Waiting', filters: { status: 'pending' } },
  { key: 'admins', label: 'Admins & Owners', filters: { adminsOnly: true } },
  { key: 'faculty', label: 'Faculty', filters: { accountType: 'faculty' } },
  { key: 'staff', label: 'Staff', filters: { accountType: 'staff' } },
  { key: 'student', label: 'Students', filters: { accountType: 'student' } },
  { key: 'active_member', label: 'Active Members', filters: { accountType: 'active_member' } },
  { key: 'alumni', label: 'Alumni', filters: { accountType: 'alumni' } },
  { key: 'removed', label: 'Declined / removed', filters: { status: 'rejected' } },
];

/** Spec §15 "Manage users and roles", §42 "Users and roles". University Admins only (server). */
export default function MembersScreen() {
  const { spacing } = useTheme();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState(1);
  const base = FILTERS.find((f) => f.key === filter)?.filters ?? {};
  const data = useQuery(
    `members:${filter}:${query}:${pages}`,
    async () => {
      const all: AdminMemberRow[] = [];
      for (let p = 0; p < pages; p++) {
        all.push(...(await listMembers({ ...base, search: query, offset: p * MEMBER_PAGE_SIZE })));
      }
      return all;
    },
    'We couldn’t load members.',
    { keepPrevious: true },
  );

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload} keyboardAware>
      <Input
        label="Search by name, username or email"
        value={search}
        onChangeText={setSearch}
        autoCapitalize="none"
        returnKeyType="search"
        onSubmitEditing={() => {
          setPages(1);
          setQuery(search);
        }}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        {FILTERS.map((f) => (
          <Chip
            key={f.key}
            role="radio"
            label={f.label}
            selected={f.key === filter}
            onPress={() => {
              setFilter(f.key);
              setPages(1);
            }}
          />
        ))}
      </View>
      {data.status === 'idle' || data.status === 'loading' ? (
        <LoadingState />
      ) : data.status === 'error' ? (
        <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
      ) : data.data.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No members found"
          message="Try another search or filter."
        />
      ) : (
        <>
          <Text variant="caption" color="textMuted">
            {data.data[0]?.total_count ?? 0} members
          </Text>
          {data.data.map((m) => (
            <MemberRow key={m.id} m={m} />
          ))}
          {data.data.length < (data.data[0]?.total_count ?? 0) ? (
            <Button label="Show more" variant="outline" onPress={() => setPages((p) => p + 1)} />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function MemberRow({ m }: { m: AdminMemberRow }) {
  const { colors, radius, spacing } = useTheme();
  const status = STATUS_BADGE[m.verification_status];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${m.display_name}, ${ACCOUNT_TYPE_LABELS[m.account_type]}, ${status.label}`}
      onPress={() => router.push(`/admin/members/${m.id}`)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: spacing.md,
        alignItems: 'center',
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Avatar path={m.avatar_path} name={m.display_name} size={44} />
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <Text variant="bodyStrong">{m.display_name || 'Unnamed account'}</Text>
        <Text variant="caption" color="textMuted" numberOfLines={1}>
          {m.email}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Badge label={ACCOUNT_TYPE_LABELS[m.account_type]} tone="neutral" />
          {m.is_owner ? <Badge label="Owner" tone="brand" /> : null}
          {m.is_admin ? (
            <Badge label="University Admin" tone={m.is_owner ? 'dark' : 'brand'} />
          ) : null}
          <Badge label={status.label} tone={status.tone} />
          {m.grant_count ? <Badge label={`+${m.grant_count} access`} tone="dark" /> : null}
        </View>
      </View>
    </Pressable>
  );
}
