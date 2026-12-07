import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, View } from 'react-native';

import { Badge, Button, Card, ErrorState, Notice, Screen, Text } from '@/components/ui';
import { DeleteAccountButton } from '@/features/account';
import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { useTheme } from '@/theme';
import type { Profile } from '@/types/database';

function explanation(p: Profile): { title: string; body: string } {
  const type = ACCOUNT_TYPE_LABELS[p.account_type];
  switch (p.verification_status) {
    case 'pending':
      return {
        title: 'Verification in review',
        body:
          p.account_type === 'alumni'
            ? 'Your email is confirmed. A University Admin is confirming that you graduated. You’ll get full access once they approve.'
            : `Your university email is confirmed. A University Admin is confirming your ${type} role. You’ll get full access once they approve.`,
      };
    case 'rejected':
      return {
        title: 'Verification declined',
        body:
          p.verification_note ??
          'Your university couldn’t confirm this account. Contact your university for help.',
      };
    case 'unverified':
    default:
      return {
        title: 'Not verified',
        body:
          p.account_type === 'student'
            ? 'Student accounts are verified with your confirmed student email. If you changed your email, switch back to your student address.'
            : 'This account isn’t verified for your university yet.',
      };
  }
}

/** Signed in but not (yet) a verified member: explain why and what happens next. */
export default function AccountStatusScreen() {
  const { spacing } = useTheme();
  const { signOut } = useSession();
  const profile = useMyProfile();
  const { reload } = profile;

  // Pick up an approval when the person comes back to the app.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    return () => sub.remove();
  }, [reload]);

  return (
    <Screen>
      <Text variant="title">Your account</Text>
      {profile.status === 'error' ? (
        <ErrorState message={profile.message} retry={{ label: 'Try again', onPress: reload }} />
      ) : profile.status === 'missing' ? (
        <Notice
          tone="error"
          title="Profile missing"
          message="Your account has no Get Active profile. Delete it below and sign up again, or contact support."
        />
      ) : profile.status === 'ready' ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="heading">{profile.profile.display_name}</Text>
            <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
              <Badge label={ACCOUNT_TYPE_LABELS[profile.profile.account_type]} />
              <Badge
                label={explanation(profile.profile).title}
                tone={profile.profile.verification_status === 'pending' ? 'yellow' : 'orange'}
              />
            </View>
            <Text color="textMuted">{explanation(profile.profile).body}</Text>
          </View>
        </Card>
      ) : null}
      <Button label="Check again" variant="outline" onPress={reload} />
      <Button
        label="Change password"
        variant="ghost"
        onPress={() => router.push('/update-password')}
      />
      <Button label="Sign out" variant="outline" onPress={() => void signOut()} />
      <DeleteAccountButton />
    </Screen>
  );
}
