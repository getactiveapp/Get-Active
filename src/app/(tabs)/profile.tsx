import { router } from 'expo-router';
import { View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  ListGroup,
  ListRow,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { appVariant, isDevelopment } from '@/config/env';
import { AppearanceSetting } from '@/components/appearance-setting';
import { Avatar } from '@/components/avatar';
import { ProfileConnectionsSection } from '@/components/profile-connections';
import { DeleteAccountButton } from '@/features/account';
import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import {
  ACCOUNT_TYPE_LABELS,
  canUseFriendFinder,
  useMyRoles,
  usePermissions,
} from '@/features/rbac';
import { getAccountStanding, suspensionEndText } from '@/features/safety';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const VERIFICATION_LABEL = {
  unverified: { label: 'Not verified', tone: 'neutral' },
  pending: { label: 'Verification pending', tone: 'yellow' },
  verified: { label: 'Verified', tone: 'green' },
  rejected: { label: 'Verification declined', tone: 'orange' },
} as const;

/** Shown only while a University Admin has paused the account (spec §44). */
function PausedNotice() {
  const standing = useQuery(
    'account-standing',
    getAccountStanding,
    'We couldn’t check your account standing.',
  );
  if (standing.status !== 'ready' || !standing.data.suspended) return null;
  return (
    <Notice
      tone="brand"
      title="Your account is paused"
      message={`${standing.data.reason ?? ''} · ${suspensionEndText(standing.data.endsAt)}. Posting, events you host, Friend Finder and The Yard are paused. See Privacy & safety.`}
    />
  );
}

function ProfileDetails() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const permissions = usePermissions();
  const roles = useMyRoles();

  if (profile.status === 'idle' || profile.status === 'loading') {
    return <LoadingState message="Loading your profile…" />;
  }
  if (profile.status === 'error') {
    return (
      <ErrorState
        message={profile.message}
        retry={{ label: 'Try again', onPress: profile.reload }}
      />
    );
  }
  if (profile.status === 'missing') {
    return (
      <EmptyState
        icon="person-outline"
        title="Profile not set up"
        message="Your account has no Get Active profile. Sign out and contact support."
      />
    );
  }

  const { profile: p } = profile;
  const verification = VERIFICATION_LABEL[p.verification_status];
  const perms = permissions.permissions;
  const hasAlumniHub =
    p.account_type === 'alumni' || p.account_type === 'active_alum' || roles.isOwner;
  const friendFinderEnabled = canUseFriendFinder(
    p.account_type,
    perms.has('community.friend_finder'),
    roles.isOwner,
  );
  const showActiveMember = p.account_type === 'student' || p.account_type === 'active_member';
  const hasAdminTools =
    perms.has('users.manage') ||
    perms.has('roles.manage') ||
    perms.has('applications.review_active_member') ||
    perms.has('posts.moderate') ||
    perms.has('moderation.manage');

  return (
    <>
      <Card>
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Avatar path={p.avatar_path} name={p.display_name} size={64} />
            <View style={{ flex: 1 }}>
              <Text variant="heading">{p.display_name || 'Unnamed account'}</Text>
              {p.username ? <Text color="textMuted">@{p.username}</Text> : null}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
            {roles.isOwner ? <Badge label="Owner" tone="brand" /> : null}
            {!roles.isOwner && roles.isUniversityAdmin ? (
              <Badge label="University Admin" tone="dark" />
            ) : null}
            <Badge
              label={ACCOUNT_TYPE_LABELS[p.account_type]}
              tone={roles.isOwner ? 'neutral' : 'brand'}
            />
            <Badge label={verification.label} tone={verification.tone} />
          </View>
          {p.job_title ? <Text>{p.job_title}</Text> : null}
          {p.graduation_year ? <Text color="textMuted">Class of {p.graduation_year}</Text> : null}
          {p.bio ? <Text>{p.bio}</Text> : null}
          {/* Developer detail: only in development builds. */}
          {isDevelopment ? (
            <Text color="textMuted">
              {permissions.status === 'ready'
                ? `${perms.size} permissions active`
                : permissions.status === 'error'
                  ? permissions.message
                  : 'Checking permissions…'}
            </Text>
          ) : permissions.status === 'error' ? (
            <Text color="textMuted">{permissions.message}</Text>
          ) : null}
        </View>
      </Card>
      <PausedNotice />

      {hasAlumniHub ? (
        <Button label="Alumni hub" onPress={() => router.push('/alumni')} />
      ) : (
        <Button label="Edit profile" onPress={() => router.push('/edit-profile')} />
      )}

      <ListGroup title="Activity">
        {hasAlumniHub ? (
          <ListRow
            label="Edit profile"
            icon="create-outline"
            onPress={() => router.push('/edit-profile')}
          />
        ) : null}
        <ListRow
          label="Your events"
          icon="calendar-outline"
          onPress={() => router.push('/events/mine')}
        />
        <ListRow
          label="Organizations"
          icon="people-outline"
          onPress={() => router.push('/organizations')}
        />
        {perms.has('posts.create') ? (
          <ListRow
            label="Post an update"
            icon="add-circle-outline"
            onPress={() => router.push('/posts/new')}
          />
        ) : null}
        {perms.has('analytics.view_own_events') ? (
          <ListRow
            label="Event analytics"
            icon="bar-chart-outline"
            onPress={() => router.push('/analytics')}
          />
        ) : null}
        {perms.has('attendance.view_own') ? (
          <ListRow
            label="Attendance history"
            icon="checkmark-done-outline"
            onPress={() => router.push('/attendance')}
          />
        ) : null}
        {showActiveMember ? (
          <ListRow
            label={
              p.account_type === 'active_member'
                ? 'Active Member status'
                : 'Become an Active Member'
            }
            icon="star-outline"
            onPress={() => router.push('/active-member')}
          />
        ) : null}
      </ListGroup>

      {friendFinderEnabled ? <ProfileConnectionsSection /> : null}

      <View style={{ gap: spacing.sm }}>
        <Text variant="subheading">Settings</Text>
        <AppearanceSetting />
        <ListGroup>
          <ListRow
            label="Interests"
            icon="sparkles-outline"
            onPress={() => router.push('/interests')}
          />
          {friendFinderEnabled ? (
            <ListRow
              label="Friend Finder privacy"
              icon="heart-outline"
              onPress={() => router.push('/friend-finder/settings')}
            />
          ) : null}
          <ListRow
            label="Notification settings"
            icon="notifications-outline"
            onPress={() => router.push('/notification-settings')}
          />
          <ListRow
            label="Privacy & safety"
            icon="shield-checkmark-outline"
            onPress={() => router.push('/privacy-safety')}
          />
          <ListRow
            label="Blocked members"
            icon="ban-outline"
            onPress={() => router.push('/blocked-members')}
          />
          <ListRow
            label="University announcements"
            icon="megaphone-outline"
            onPress={() => router.push('/announcements')}
          />
          <ListRow
            label="Help & support"
            icon="help-circle-outline"
            onPress={() => router.push('/help-support')}
          />
          <ListRow
            label="Change password"
            icon="key-outline"
            onPress={() => router.push('/update-password')}
          />
        </ListGroup>
      </View>

      {hasAdminTools ? (
        <ListGroup title="Admin tools">
          {perms.has('users.manage') ? (
            <ListRow
              label="Verify accounts"
              icon="person-add-outline"
              onPress={() => router.push('/review-accounts')}
            />
          ) : null}
          {perms.has('roles.manage') ? (
            <ListRow
              label="Review manual check-ins"
              icon="location-outline"
              onPress={() => router.push('/review-manual-check-ins')}
            />
          ) : null}
          {perms.has('applications.review_active_member') ? (
            <ListRow
              label="Review Active Member applications"
              icon="document-text-outline"
              onPress={() => router.push('/review-applications')}
            />
          ) : null}
          {perms.has('posts.moderate') || perms.has('moderation.manage') ? (
            <ListRow
              label="Review reports"
              icon="flag-outline"
              onPress={() => router.push('/review-reports')}
            />
          ) : null}
          {perms.has('roles.manage') ? (
            <ListRow
              label="Review organization contacts"
              icon="business-outline"
              onPress={() => router.push('/review-organization-contacts')}
            />
          ) : null}
        </ListGroup>
      ) : null}
    </>
  );
}

export default function ProfileScreen() {
  const { spacing } = useTheme();
  const { status, devPreview, setDevPreview, signOut } = useSession();

  return (
    <Screen inTabBar>
      <Text variant="title">Profile</Text>
      {devPreview && status !== 'signed_in' ? (
        <>
          <Card>
            <View style={{ gap: spacing.sm }}>
              <Badge label="Development preview" tone="orange" />
              <Text color="textMuted">
                You’re browsing the app shell without an account. This mode only exists in
                development builds.
              </Text>
            </View>
          </Card>
          <AppearanceSetting />
        </>
      ) : (
        <ProfileDetails />
      )}
      {isDevelopment ? (
        <Text variant="caption" color="textMuted">
          Build: {appVariant}
        </Text>
      ) : null}
      {devPreview && status !== 'signed_in' ? (
        <Button label="Exit preview" variant="outline" onPress={() => setDevPreview(false)} />
      ) : (
        <>
          <Button label="Sign out" variant="outline" onPress={() => void signOut()} />
          <DeleteAccountButton />
        </>
      )}
    </Screen>
  );
}
