import { View } from 'react-native';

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
import { appVariant } from '@/config/env';
import { phaseLabel } from '@/constants/roadmap';
import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { ACCOUNT_TYPE_LABELS, usePermissions } from '@/features/rbac';
import { useTheme } from '@/theme';

const VERIFICATION_LABEL = {
  unverified: { label: 'Not verified', tone: 'neutral' },
  pending: { label: 'Verification pending', tone: 'yellow' },
  verified: { label: 'Verified', tone: 'green' },
  rejected: { label: 'Verification declined', tone: 'orange' },
} as const;

function ProfileDetails() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const permissions = usePermissions();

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
        message={`Profile setup and university verification are built in ${phaseLabel(2)}.`}
      />
    );
  }

  const { profile: p } = profile;
  const verification = VERIFICATION_LABEL[p.verification_status];
  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="heading">{p.display_name || 'Unnamed account'}</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Badge label={ACCOUNT_TYPE_LABELS[p.account_type]} />
          <Badge label={verification.label} tone={verification.tone} />
        </View>
        <Text color="textMuted">
          {permissions.status === 'ready'
            ? `${permissions.permissions.size} permissions active`
            : permissions.status === 'error'
              ? permissions.message
              : 'Checking permissions…'}
        </Text>
      </View>
    </Card>
  );
}

export default function ProfileScreen() {
  const { spacing } = useTheme();
  const { status, devPreview, setDevPreview, signOut } = useSession();

  return (
    <Screen>
      <Text variant="title">Profile</Text>
      {devPreview && status !== 'signed_in' ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Badge label="Development preview" tone="orange" />
            <Text color="textMuted">
              You’re browsing the app shell without an account. This mode only exists in development
              builds.
            </Text>
          </View>
        </Card>
      ) : (
        <ProfileDetails />
      )}
      <Text variant="caption" color="textMuted">
        Build: {appVariant}
      </Text>
      {devPreview && status !== 'signed_in' ? (
        <Button label="Exit preview" variant="outline" onPress={() => setDevPreview(false)} />
      ) : (
        <Button label="Sign out" variant="outline" onPress={() => void signOut()} />
      )}
    </Screen>
  );
}
