import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { NavRow, StatGrid, StatTile } from '@/components/admin/parts';
import { Chip } from '@/components/chip';
import { Toggle } from '@/components/toggle';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  fetchAlumniAnalytics,
  listAlumniMemberships,
  membershipSourceLabel,
  type AlumniAnalyticsPeriod,
  formatMembershipDate,
} from '@/features/alumni';
import { useCampus } from '@/features/events';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AdminAlumniMembershipRow } from '@/types/database';

const PERIODS: { days: AlumniAnalyticsPeriod; label: string }[] = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
];

/**
 * Spec §42 "Alumni and Active Alum" + §43 analytics: alumni engagement totals (Faculty and
 * admins with analytics.view_university) and Active Alum memberships (University Admins).
 */
export default function AdminAlumniScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const permissions = usePermissions();
  const perms = permissions.permissions;
  const canAnalytics = perms.has('analytics.view_university');
  const canManage = perms.has('users.manage');
  const [days, setDays] = useState<AlumniAnalyticsPeriod>(30);
  const [showEnded, setShowEnded] = useState(false);
  const [now] = useState(() => Date.now());
  const analytics = useQuery(
    canAnalytics ? `alumni-analytics:${days}` : null,
    () => fetchAlumniAnalytics(days),
    'We couldn’t load alumni analytics.',
    { keepPrevious: true },
  );
  const memberships = useQuery(
    canManage ? `alumni-memberships:${showEnded}` : null,
    () => listAlumniMemberships(showEnded),
    'We couldn’t load Active Alum memberships.',
    { keepPrevious: true },
  );

  if (permissions.status !== 'ready' || campus.loading) return <LoadingState />;
  if (!canAnalytics && !canManage) {
    return (
      <Screen edges={['left', 'right']}>
        <EmptyState
          icon="lock-closed-outline"
          title="No access"
          message="Alumni numbers are for Faculty and University Admins."
        />
      </Screen>
    );
  }
  const day = (iso: string) => formatMembershipDate(iso, campus.timeZone);

  return (
    <Screen
      edges={['left', 'right']}
      refreshing={false}
      onRefresh={() => {
        analytics.reload();
        memberships.reload();
      }}
    >
      {canAnalytics ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            {PERIODS.map((p) => (
              <Chip
                key={p.days}
                role="radio"
                label={p.label}
                selected={p.days === days}
                onPress={() => setDays(p.days)}
              />
            ))}
          </View>
          {analytics.status === 'idle' || analytics.status === 'loading' ? (
            <LoadingState />
          ) : analytics.status === 'error' ? (
            <ErrorState
              message={analytics.message}
              retry={{ label: 'Try again', onPress: analytics.reload }}
            />
          ) : (
            <>
              <Text variant="subheading">Alumni</Text>
              <StatGrid>
                <StatTile label="Verified Alumni" value={String(analytics.data.alumni)} />
                <StatTile label="Active Alum" value={String(analytics.data.activeAlum)} />
                <StatTile
                  label="Waiting for verification"
                  value={String(analytics.data.awaitingVerification)}
                />
                <StatTile label="In the Alumni Network" value={String(analytics.data.inNetwork)} />
                <StatTile
                  label="Opened the app"
                  value={String(analytics.data.activeInPeriod)}
                  hint={`last ${days} days`}
                />
                <StatTile
                  label="Memberships"
                  value={String(
                    analytics.data.membershipsComplimentary + analytics.data.membershipsPaid,
                  )}
                  hint={`${analytics.data.membershipsComplimentary} complimentary · ${analytics.data.membershipsPaid} paid`}
                />
              </StatGrid>
              <Text variant="subheading">Engagement</Text>
              <StatGrid>
                <StatTile
                  label="Alumni events"
                  value={String(analytics.data.alumniEvents)}
                  hint="recent and upcoming"
                />
                <StatTile label="Alumni RSVPs" value={String(analytics.data.alumniRegistrations)} />
                <StatTile label="Alumni check-ins" value={String(analytics.data.alumniCheckIns)} />
                <StatTile
                  label="Events by Active Alum"
                  value={String(analytics.data.eventsByActiveAlum)}
                />
                <StatTile
                  label="Posts by Active Alum"
                  value={String(analytics.data.postsByActiveAlum)}
                />
              </StatGrid>
              <Text variant="subheading">Alumni by decade</Text>
              <Card>
                <View style={{ gap: spacing.xs }}>
                  {analytics.data.byDecade.map((d) => (
                    <Text key={d.decade}>
                      {d.decade}s: {d.members}
                    </Text>
                  ))}
                  {analytics.data.smallGroups > 0 ? (
                    <Text color="textMuted">
                      {analytics.data.byDecade.length ? 'Other decades' : 'All decades'}:{' '}
                      {analytics.data.smallGroups} (groups under 5 are combined for privacy)
                    </Text>
                  ) : null}
                  {analytics.data.byDecade.length === 0 && analytics.data.smallGroups === 0 ? (
                    <Text color="textMuted">No verified alumni yet.</Text>
                  ) : null}
                </View>
              </Card>
              <Text variant="subheading">Top alumni events</Text>
              {analytics.data.topEvents.length === 0 ? (
                <Text color="textMuted">No alumni events in this period.</Text>
              ) : (
                analytics.data.topEvents.map((e) => (
                  <NavRow
                    key={e.id}
                    icon="calendar-outline"
                    label={e.title}
                    hint={`${day(e.startsAt)} · ${e.going} going · ${e.checkIns} checked in`}
                    onPress={() => router.push(`/events/${e.id}`)}
                  />
                ))
              )}
              <Notice message="Totals only. No names, emails or locations." />
            </>
          )}
        </>
      ) : null}

      {canManage ? (
        <>
          <Text variant="subheading">Active Alum memberships</Text>
          <Text variant="caption" color="textMuted">
            To give someone a complimentary membership, open their page in Members (Alumni filter).
            Paid memberships will appear here once payments are set up.
          </Text>
          <Toggle label="Show ended memberships" value={showEnded} onValueChange={setShowEnded} />
          {memberships.status === 'idle' || memberships.status === 'loading' ? (
            <LoadingState />
          ) : memberships.status === 'error' ? (
            <ErrorState
              message={memberships.message}
              retry={{ label: 'Try again', onPress: memberships.reload }}
            />
          ) : memberships.data.length === 0 ? (
            <EmptyState icon="star-outline" title="No Active Alum memberships" />
          ) : (
            memberships.data.map((m) => <MembershipRow key={m.id} m={m} day={day} now={now} />)
          )}
        </>
      ) : null}
    </Screen>
  );
}

function MembershipRow({
  m,
  day,
  now,
}: {
  m: AdminAlumniMembershipRow;
  day: (iso: string) => string;
  now: number;
}) {
  const { colors, radius, spacing } = useTheme();
  const current = m.status === 'active' && (!m.ends_at || new Date(m.ends_at).getTime() > now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={m.display_name}
      onPress={() => router.push(`/admin/members/${m.user_id}`)}
      style={({ pressed }) => ({
        gap: spacing.xxs,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs }}
      >
        <Text variant="bodyStrong">{m.display_name}</Text>
        {m.graduation_year ? (
          <Badge label={`Class of ${m.graduation_year}`} tone="neutral" />
        ) : null}
        <Badge
          label={current ? 'Current' : m.status === 'expired' ? 'Expired' : 'Ended'}
          tone={current ? 'green' : 'neutral'}
        />
      </View>
      <Text variant="caption">{membershipSourceLabel(m.source)}</Text>
      <Text variant="caption" color="textMuted">
        {day(m.starts_at)} –{' '}
        {m.ended_at ? day(m.ended_at) : m.ends_at ? day(m.ends_at) : 'no end date'}
        {m.granted_by_name ? ` · given by ${m.granted_by_name}` : ''}
      </Text>
      {m.reason ? (
        <Text variant="caption" color="textMuted">
          Reason: {m.reason}
        </Text>
      ) : null}
      {m.end_reason ? (
        <Text variant="caption" color="textMuted">
          Ended: {m.end_reason}
        </Text>
      ) : null}
    </Pressable>
  );
}
