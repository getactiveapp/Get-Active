import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { NavRow, StatGrid, StatTile } from '@/components/admin/parts';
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
import { fetchAlumniHub, isAlumniAccount, type AlumniHubEvent } from '@/features/alumni';
import { formatEventWhen, useCampus } from '@/features/events';
import { useMyProfile } from '@/features/profile';
import { ACCOUNT_TYPE_LABELS, useMyRoles } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/**
 * Spec §13/§14/§60 "ALUMNI — How do I stay connected to my school?": the Alumni hub.
 * Alumni events, the opt-in Alumni Network, your alumni profile and Active Alum status.
 * Every number comes from the permission-checked alumni_hub() RPC.
 */
export default function AlumniHubScreen() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const campus = useCampus();
  const roles = useMyRoles();
  const me = profile.status === 'ready' ? profile.profile : null;
  const isAllowedRole = Boolean(me && (isAlumniAccount(me.account_type) || roles.isOwner));
  const allowed = Boolean(me && isAllowedRole && me.verification_status === 'verified');
  const hub = useQuery(
    allowed ? `alumni-hub:${me?.id}:${me?.account_type}` : null,
    fetchAlumniHub,
    'We couldn’t load the Alumni hub.',
    { keepPrevious: true },
  );

  if (profile.status === 'idle' || profile.status === 'loading' || campus.loading) {
    return <LoadingState />;
  }
  if (!me || !isAllowedRole) {
    return (
      <Screen edges={['left', 'right']}>
        <EmptyState
          icon="school-outline"
          title="For alumni"
          message="The Alumni hub is for Alumni and Active Alum accounts."
        />
      </Screen>
    );
  }
  if (me.verification_status !== 'verified') {
    return (
      <Screen edges={['left', 'right']}>
        <EmptyState
          icon="hourglass-outline"
          title="Waiting for verification"
          message="Your school confirms alumni accounts. You’ll get a notice when yours is verified, and then the Alumni hub opens."
        />
      </Screen>
    );
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={hub.reload}>
      {hub.status === 'idle' || hub.status === 'loading' ? (
        <LoadingState />
      ) : hub.status === 'error' ? (
        <ErrorState message={hub.message} retry={{ label: 'Try again', onPress: hub.reload }} />
      ) : (
        <>
          <Card>
            <View style={{ gap: spacing.sm }}>
              <Text variant="heading">
                Welcome back{me.display_name ? `, ${me.display_name.split(' ')[0]}` : ''}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                <Badge
                  label={ACCOUNT_TYPE_LABELS[me.account_type]}
                  tone={me.account_type === 'active_alum' ? 'brand' : 'neutral'}
                />
                {hub.data.graduationYear ? (
                  <Badge label={`Class of ${hub.data.graduationYear}`} tone="neutral" />
                ) : null}
              </View>
              <Text color="textMuted">
                Stay connected to {campus.university?.name ?? 'your school'}: alumni events,
                reunions and fellow graduates.
              </Text>
            </View>
          </Card>

          {!hub.data.hasAlumniProfile ? (
            <Notice
              tone="brand"
              title="Add your alumni details"
              message="Share your degree, city and work, and choose whether other alumni can find you in the Alumni Network."
            />
          ) : null}

          <StatGrid>
            <StatTile label="Alumni in the network" value={String(hub.data.networkCount)} />
            <StatTile
              label="From your class"
              value={hub.data.graduationYear ? String(hub.data.classmatesInNetwork) : '–'}
              hint={hub.data.inNetwork ? 'You’re listed' : 'You’re not listed'}
            />
          </StatGrid>

          <NavRow
            icon="people-outline"
            label="Alumni Network"
            hint="Find alumni from your school by class, industry or city"
            onPress={() => router.push('/alumni/network')}
          />
          <NavRow
            icon="create-outline"
            label="Your alumni profile"
            hint={hub.data.hasAlumniProfile ? 'Degree, city, work and privacy' : 'Not set up yet'}
            onPress={() => router.push('/alumni/profile')}
          />
          <NavRow
            icon="star-outline"
            label={
              me.account_type === 'active_alum' ? 'Your Active Alum membership' : 'Active Alum'
            }
            hint={
              me.account_type === 'active_alum'
                ? 'Post, host events and see your analytics'
                : 'What Active Alum adds'
            }
            onPress={() => router.push('/alumni/active-alum')}
          />

          <Text variant="subheading">Alumni events</Text>
          {hub.data.upcomingEvents.length === 0 ? (
            <EmptyState
              icon="calendar-outline"
              title="No alumni events yet"
              message="Homecoming, reunions and alumni panels show up here when your school or Active Alum post them."
            />
          ) : (
            hub.data.upcomingEvents.map((e) => (
              <AlumniEventRow key={e.id} e={e} timeZone={campus.timeZone} />
            ))
          )}
        </>
      )}
    </Screen>
  );
}

function AlumniEventRow({ e, timeZone }: { e: AlumniHubEvent; timeZone: string }) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={e.title}
      onPress={() => router.push(`/events/${e.id}`)}
      style={({ pressed }) => ({
        gap: spacing.xs,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: e.myClass ? colors.brand : colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        {e.myClass ? <Badge label="Your class reunion" tone="brand" /> : null}
        {e.reunionClassYear && !e.myClass ? (
          <Badge label={`Class of ${e.reunionClassYear} reunion`} tone="neutral" />
        ) : null}
        {!e.reunionClassYear ? <Badge label="Alumni event" tone="neutral" /> : null}
      </View>
      <Text variant="bodyStrong">{e.title}</Text>
      <Text variant="caption" color="textMuted">
        {formatEventWhen(e.startsAt, e.endsAt, timeZone)}
      </Text>
      <Text variant="caption" color="textMuted">
        {e.hostName}
        {e.locationName ? ` · ${e.locationName}` : ''}
      </Text>
      <Text variant="caption">{e.goingCount} going</Text>
    </Pressable>
  );
}
