import { useState } from 'react';
import { View } from 'react-native';

import { StatGrid, StatTile, TrendChart } from '@/components/admin/parts';
import { Chip } from '@/components/chip';
import { Card, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import {
  ANALYTICS_PERIODS,
  fetchUniversityAnalytics,
  formatPercent,
  percent,
  type AnalyticsPeriod,
  type TrendPoint,
} from '@/features/admin';
import { formatEventDay, useCampus } from '@/features/events';
import { ACCOUNT_TYPE_LABELS, usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const METRICS: { key: keyof Omit<TrendPoint, 'from' | 'to'>; label: string }[] = [
  { key: 'activeUsers', label: 'Active members' },
  { key: 'registrations', label: 'Registrations' },
  { key: 'checkIns', label: 'Check-ins' },
  { key: 'posts', label: 'Posts' },
  { key: 'yardListings', label: 'Yard listings' },
];

function periodLabel(days: AnalyticsPeriod) {
  return days === 365 ? '1 year' : `${days} days`;
}

function shortDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Spec §10 "university-wide analytics", §42 "Analytics", §43. Aggregate counts only: the
 * server never returns names, member ids or locations here.
 */
export default function UniversityAnalyticsScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const perms = usePermissions();
  const allowed = perms.permissions.has('analytics.view_university');
  const [days, setDays] = useState<AnalyticsPeriod>(30);
  const [metric, setMetric] = useState<(typeof METRICS)[number]['key']>('activeUsers');
  const data = useQuery(
    allowed ? `uni-analytics:${days}` : null,
    () => fetchUniversityAnalytics(days),
    'We couldn’t load university analytics.',
    { keepPrevious: true },
  );
  if (perms.status === 'loading' || perms.status === 'idle') return <LoadingState />;
  if (!allowed)
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="University analytics"
        message="Faculty and University Admins see campus-wide numbers. Staff can be given access by an admin."
      />
    );
  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  const a = data.data;
  const showUp = percent(a.events.endedCheckIns, a.events.endedRegistrations);
  const bars = a.trends.points.map((p) => ({
    label:
      a.trends.bucket === 'month'
        ? new Date(`${p.from}T12:00:00`).toLocaleDateString('en-US', { month: 'short' })
        : shortDate(p.from),
    value: p[metric],
  }));

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {ANALYTICS_PERIODS.map((d) => (
          <Chip
            key={d}
            role="radio"
            label={periodLabel(d)}
            selected={d === days}
            onPress={() => setDays(d)}
          />
        ))}
      </View>
      <Text variant="caption" color="textMuted">
        {shortDate(a.from)} – {shortDate(a.to)} · campus time
      </Text>

      <Text variant="subheading">Active members</Text>
      <StatGrid>
        <StatTile label="Today" value={String(a.activeUsers.today)} />
        <StatTile label="Last 7 days" value={String(a.activeUsers.last7)} />
        <StatTile label="Last 30 days" value={String(a.activeUsers.last30)} />
        <StatTile
          label={`In ${periodLabel(days)}`}
          value={String(a.activeUsers.inPeriod)}
          hint={`${formatPercent(percent(a.activeUsers.inPeriod, a.members.total))} of members`}
        />
      </StatGrid>

      <Card>
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">
            Trends, by {a.trends.bucket === 'month' ? 'month' : 'week'}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            {METRICS.map((m) => (
              <Chip
                key={m.key}
                role="radio"
                label={m.label}
                selected={m.key === metric}
                onPress={() => setMetric(m.key)}
              />
            ))}
          </View>
          <TrendChart bars={bars} />
        </View>
      </Card>

      <Text variant="subheading">Events and attendance</Text>
      <StatGrid>
        <StatTile
          label="Events held"
          value={String(a.events.heldInPeriod)}
          hint={`${a.events.upcoming} upcoming`}
        />
        <StatTile label="Registrations" value={String(a.events.registrations)} />
        <StatTile
          label="Check-ins"
          value={String(a.events.checkIns)}
          hint={
            a.events.pendingCheckIns
              ? `${a.events.pendingCheckIns} waiting for review`
              : 'Verified I’m Here'
          }
        />
        <StatTile
          label="Show-up rate"
          value={formatPercent(showUp)}
          hint="Ended events: check-ins ÷ going"
        />
        <StatTile label="Event likes" value={String(a.events.likes)} />
        <StatTile label="Cancelled" value={String(a.events.cancelledInPeriod)} />
      </StatGrid>

      <Text variant="subheading">Student participation</Text>
      <StatGrid>
        <StatTile
          label="Students"
          value={String(a.participation.students)}
          hint="Students and Active Members"
        />
        <StatTile
          label="Registered for an event"
          value={formatPercent(percent(a.participation.registered, a.participation.students))}
          hint={`${a.participation.registered} students`}
        />
        <StatTile
          label="Checked in at an event"
          value={formatPercent(percent(a.participation.checkedIn, a.participation.students))}
          hint={`${a.participation.checkedIn} students`}
        />
      </StatGrid>

      <Text variant="subheading">Popular events</Text>
      {a.popularEvents.length === 0 ? (
        <Text color="textMuted">No events in this window yet.</Text>
      ) : (
        a.popularEvents.map((e, i) => (
          <Card key={e.id}>
            <View style={{ gap: spacing.xxs }}>
              <Text variant="bodyStrong">
                {i + 1}. {e.title}
              </Text>
              <Text variant="caption" color="textMuted">
                {formatEventDay(new Date(e.startsAt), campus.timeZone)} · {e.hostName}
              </Text>
              <Text variant="caption">
                {e.registrations} going · {e.checkIns} checked in · {e.likes} likes
              </Text>
            </View>
          </Card>
        ))
      )}

      <Text variant="subheading">Organizations</Text>
      <Text variant="caption" color="textMuted">
        {a.organizations.active} active organizations
      </Text>
      {a.organizations.top.length === 0 ? (
        <Text color="textMuted">No organization events or posts in this window.</Text>
      ) : (
        a.organizations.top.map((o) => (
          <Card key={o.id}>
            <View style={{ gap: spacing.xxs }}>
              <Text variant="bodyStrong">{o.name}</Text>
              <Text variant="caption">
                {o.events} events · {o.registrations} going · {o.checkIns} check-ins · {o.posts}{' '}
                posts
              </Text>
            </View>
          </Card>
        ))
      )}

      <Text variant="subheading">Posts and campus activity</Text>
      <StatGrid>
        <StatTile
          label="Posts"
          value={String(a.posts.created)}
          hint={`${a.posts.posters} posters`}
        />
        <StatTile label="Post likes" value={String(a.posts.likes)} />
        <StatTile label="Post shares" value={String(a.posts.shares)} />
        <StatTile label="Events created" value={String(a.campusActivity.eventsCreated)} />
        <StatTile label="Yard listings" value={String(a.campusActivity.yardListingsPublished)} />
        <StatTile
          label="Yard exchanges done"
          value={String(a.campusActivity.yardExchangesCompleted)}
        />
        <StatTile label="HYPE MAN questions" value={String(a.campusActivity.hypeManQuestions)} />
      </StatGrid>

      <Text variant="subheading">Members</Text>
      <StatGrid>
        {(['student', 'active_member', 'faculty', 'staff', 'alumni', 'active_alum'] as const).map(
          (t) => (
            <StatTile
              key={t}
              label={ACCOUNT_TYPE_LABELS[t]}
              value={String(a.members.byType[t] ?? 0)}
            />
          ),
        )}
        <StatTile label="New in window" value={String(a.members.newInPeriod)} />
        <StatTile label="Waiting for verification" value={String(a.members.pendingVerification)} />
      </StatGrid>

      <Text variant="caption" color="textMuted">
        Counts only. Get Active never shows who was active or where anyone was here. “Active” means
        the member opened the app that day.
      </Text>
    </Screen>
  );
}
