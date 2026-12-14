import { router } from 'expo-router';
import { View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  ACTIVE_ALUM_BENEFITS,
  fetchMyMemberships,
  isAlumniAccount,
  isCurrentMembership,
  membershipSourceLabel,
  formatMembershipDate,
} from '@/features/alumni';
import { useCampus } from '@/features/events';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/**
 * Spec §14 Active Alum (enhanced paid alumni account) and §52 "Premium access must be determined
 * by verified backend subscription state". Shows the member's real membership state. Paid
 * checkout isn't built yet, so there is no buy button: the screen says so plainly.
 */
export default function ActiveAlumScreen() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const campus = useCampus();
  const perms = usePermissions().permissions;
  const me = profile.status === 'ready' ? profile.profile : null;
  const memberships = useQuery(
    me && isAlumniAccount(me.account_type) ? `my-memberships:${me.id}:${me.account_type}` : null,
    () => fetchMyMemberships(me?.id ?? ''),
    'We couldn’t load your membership.',
  );

  if (profile.status === 'idle' || profile.status === 'loading' || campus.loading) {
    return <LoadingState />;
  }
  if (!me || !isAlumniAccount(me.account_type)) {
    return (
      <Screen edges={['left', 'right']}>
        <EmptyState
          icon="school-outline"
          title="For alumni"
          message="Active Alum is the enhanced alumni account."
        />
      </Screen>
    );
  }
  const day = (iso: string) => formatMembershipDate(iso, campus.timeZone);
  const current =
    memberships.status === 'ready'
      ? (memberships.data.find((m) => isCurrentMembership(m)) ?? null)
      : null;
  const isActive = me.account_type === 'active_alum';

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={memberships.reload}>
      <Card>
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text variant="heading">{isActive ? 'You’re an Active Alum' : 'Active Alum'}</Text>
            {isActive ? <Badge label="Active" tone="green" /> : null}
          </View>
          {memberships.status === 'loading' || memberships.status === 'idle' ? (
            <Text color="textMuted">Checking your membership…</Text>
          ) : memberships.status === 'error' ? (
            <ErrorState
              message={memberships.message}
              retry={{ label: 'Try again', onPress: memberships.reload }}
            />
          ) : current ? (
            <>
              <Text>{membershipSourceLabel(current.source)}</Text>
              <Text color="textMuted">
                Since {day(current.starts_at)}
                {current.ends_at ? ` · until ${day(current.ends_at)}` : ' · no end date'}
              </Text>
            </>
          ) : (
            <Text color="textMuted">
              Active Alum is the enhanced alumni account. It adds creator tools to your free Alumni
              account.
            </Text>
          )}
        </View>
      </Card>

      <Text variant="subheading">{isActive ? 'What you can do' : 'What Active Alum adds'}</Text>
      <Card>
        <View style={{ gap: spacing.xs }}>
          {ACTIVE_ALUM_BENEFITS.map((b) => (
            <Text key={b}>• {b}</Text>
          ))}
        </View>
      </Card>

      {isActive ? (
        <>
          {perms.has('posts.create') ? (
            <Button label="New post" variant="outline" onPress={() => router.push('/posts/new')} />
          ) : null}
          {perms.has('events.create') ? (
            <Button
              label="New event"
              variant="outline"
              onPress={() => router.push('/events/new')}
            />
          ) : null}
          {perms.has('analytics.view_own_events') ? (
            <Button
              label="Event analytics"
              variant="outline"
              onPress={() => router.push('/analytics')}
            />
          ) : null}
          <Notice message="If your membership ends, your account goes back to a free Alumni account. Your events and posts stay up." />
        </>
      ) : (
        <Notice
          tone="brand"
          title="Paid memberships are coming"
          message="You can’t buy Active Alum in the app yet. Until paid memberships open, your University Admin can give alumni a complimentary Active Alum membership, for example alumni association leaders."
        />
      )}
    </Screen>
  );
}
