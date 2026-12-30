import { router } from 'expo-router';
import { View } from 'react-native';

import { NavRow, StatGrid, StatTile } from '@/components/admin/parts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  Text,
} from '@/components/ui';
import {
  QUEUE_KEYS,
  QUEUE_META,
  canSeeDashboard,
  fetchDashboardOverview,
  fetchUniversityAnalytics,
  formatPercent,
  openQueueTotal,
  percent,
} from '@/features/admin';
import { useMyProfile } from '@/features/profile';
import { ACCOUNT_TYPE_LABELS, usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/**
 * Spec §10, §11, §15, §42: the Faculty / Staff / University Admin dashboard. Every section
 * comes from dashboard_overview(), which returns each number only when the caller holds that
 * permission; the tab itself is hidden for other account types.
 */
export default function DashboardScreen() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const perms = usePermissions();
  const accountType = profile.status === 'ready' ? profile.profile.account_type : null;
  const allowed =
    perms.status === 'ready' && canSeeDashboard(accountType, (p) => perms.permissions.has(p));
  const overview = useQuery(
    allowed ? 'dashboard-overview' : null,
    fetchDashboardOverview,
    'We couldn’t load your dashboard.',
    { keepPrevious: true },
  );
  const showUni = overview.status === 'ready' && overview.data.universityAnalytics;
  const uni = useQuery(
    showUni ? 'dashboard-uni-30' : null,
    () => fetchUniversityAnalytics(30),
    'We couldn’t load university numbers.',
    { keepPrevious: true },
  );

  // Early states sit inside Screen too, so they get the themed background (dark mode, Phase 14).
  if (profile.status !== 'ready' || perms.status === 'loading' || perms.status === 'idle')
    return (
      <Screen inTabBar scroll={false}>
        <LoadingState />
      </Screen>
    );
  if (perms.status === 'error') {
    return (
      <Screen inTabBar scroll={false}>
        <ErrorState message={perms.message} retry={{ label: 'Try again', onPress: perms.reload }} />
      </Screen>
    );
  }
  if (!allowed) {
    return (
      <Screen inTabBar scroll={false}>
        <EmptyState
          icon="lock-closed-outline"
          title="Dashboard is for Faculty, Staff and admins"
          message="Your account doesn’t include the dashboard."
        />
      </Screen>
    );
  }
  if (overview.status === 'idle' || overview.status === 'loading')
    return (
      <Screen inTabBar scroll={false}>
        <LoadingState />
      </Screen>
    );
  if (overview.status === 'error') {
    return (
      <Screen inTabBar scroll={false}>
        <ErrorState
          message={overview.message}
          retry={{ label: 'Try again', onPress: overview.reload }}
        />
      </Screen>
    );
  }
  const o = overview.data;
  const visibleQueues = QUEUE_KEYS.filter((k) => o.queues[k] !== null);
  const waiting = openQueueTotal(o.queues);
  const role = o.isOwner
    ? 'Owner'
    : o.isUniversityAdmin
      ? 'University Admin'
      : ACCOUNT_TYPE_LABELS[profile.profile.account_type];
  const canSeeEvents = o.isUniversityAdmin || o.universityAnalytics;
  const canAnnounce = perms.permissions.has('announcements.send');

  return (
    <Screen
      inTabBar
      maxWidth="wide"
      refreshing={false}
      onRefresh={() => {
        overview.reload();
        uni.reload();
      }}
    >
      <View style={{ gap: spacing.xxs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text variant="title">Dashboard</Text>
          {o.isOwner ? <Badge label="Owner" tone="brand" /> : null}
        </View>
        <Text color="textMuted">{role}</Text>
      </View>

      {visibleQueues.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">
            {waiting ? `Needs attention (${waiting})` : 'Needs attention'}
          </Text>
          {visibleQueues
            .filter((k) => k !== 'yard_restrictions' && k !== 'member_suspensions')
            .map((k) => (
              <NavRow
                key={k}
                icon={QUEUE_META[k].icon}
                label={QUEUE_META[k].label}
                count={o.queues[k]}
                onPress={() => router.push(QUEUE_META[k].route as never)}
              />
            ))}
          {o.isUniversityAdmin ? (
            <Button
              label="Open moderation hub"
              variant="outline"
              onPress={() => router.push('/admin/moderation')}
            />
          ) : null}
        </View>
      ) : null}

      {o.myEvents ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Your events</Text>
          <StatGrid>
            <StatTile label="Upcoming" value={String(o.myEvents.upcoming)} />
            <StatTile label="Going to them" value={String(o.myEvents.goingUpcoming)} />
            <StatTile label="Check-ins, 30 days" value={String(o.myEvents.checkIns30d)} />
            <StatTile label="Drafts" value={String(o.myEvents.drafts)} />
          </StatGrid>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Button label="Host an event" onPress={() => router.push('/events/new')} />
            </View>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Button
                label="Your events"
                variant="outline"
                onPress={() => router.push('/events/mine')}
              />
            </View>
          </View>
          <Button
            label="Your event analytics"
            variant="ghost"
            onPress={() => router.push('/analytics')}
          />
        </View>
      ) : null}

      {showUni ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading">University, last 30 days</Text>
            {uni.status === 'ready' ? (
              <StatGrid>
                <StatTile label="Active members" value={String(uni.data.activeUsers.inPeriod)} />
                <StatTile label="Check-ins" value={String(uni.data.events.checkIns)} />
                <StatTile label="Registrations" value={String(uni.data.events.registrations)} />
                <StatTile
                  label="Students who checked in"
                  value={formatPercent(
                    percent(uni.data.participation.checkedIn, uni.data.participation.students),
                  )}
                />
              </StatGrid>
            ) : uni.status === 'error' ? (
              <Text color="danger">{uni.message}</Text>
            ) : (
              <LoadingState />
            )}
            <Button
              label="University analytics"
              variant="outline"
              onPress={() => router.push('/admin/analytics')}
            />
          </View>
        </Card>
      ) : null}

      {canSeeEvents || o.isUniversityAdmin || canAnnounce ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Manage</Text>
          {canAnnounce ? (
            <NavRow
              icon="megaphone-outline"
              label="Announcements"
              hint="Send official announcements and see push delivery"
              onPress={() => router.push('/admin/announcements')}
            />
          ) : null}
          {canSeeEvents ? (
            <NavRow
              icon="calendar-outline"
              label="All events"
              hint="Every event at your school, with counts"
              onPress={() => router.push('/admin/events')}
            />
          ) : null}
          {canSeeEvents ? (
            <NavRow
              icon="school-outline"
              label="Alumni"
              hint="Alumni engagement and Active Alum memberships"
              onPress={() => router.push('/admin/alumni')}
            />
          ) : null}
          {o.isUniversityAdmin ? (
            <>
              <NavRow
                icon="people-outline"
                label="Members and roles"
                hint="Admins, permissions, verification"
                onPress={() => router.push('/admin/members')}
              />
              <NavRow
                icon="school-outline"
                label="Campus and settings"
                hint="Profile, campus area, organization limits"
                onPress={() => router.push('/admin/university')}
              />
              <NavRow
                icon="mail-outline"
                label="Email rules"
                hint="Which addresses can sign up"
                onPress={() => router.push('/admin/email-rules')}
              />
              <NavRow
                icon="business-outline"
                label="Organizations"
                onPress={() => router.push('/organizations')}
              />
              <NavRow
                icon="document-text-outline"
                label="Audit log"
                hint="Every admin and safety action"
                onPress={() => router.push('/admin/audit')}
              />
            </>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}
