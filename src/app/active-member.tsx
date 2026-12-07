import { useState } from 'react';
import { View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  EMPTY_APPLICATION,
  applicationInsert,
  validateApplication,
  type ApplicationForm,
  type ApplicationFormErrors,
} from '@/features/active-member';
import { authErrorMessage } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { ActiveMemberApplication, Profile } from '@/types/database';

const STATUS_TONE = {
  pending: 'yellow',
  approved: 'green',
  rejected: 'orange',
  withdrawn: 'neutral',
} as const;

async function loadMyApplications(userId: string): Promise<ActiveMemberApplication[]> {
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase
    .from('active_member_applications')
    .select('*')
    .eq('applicant_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

function ApplicationCard({ app }: { app: ActiveMemberApplication }) {
  const { spacing } = useTheme();
  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="bodyStrong">{app.organization_name}</Text>
        <Badge
          label={app.status[0]?.toUpperCase() + app.status.slice(1)}
          tone={STATUS_TONE[app.status]}
        />
        <Text color="textMuted">
          {app.applicant_role_title} · {app.organization_category}
        </Text>
        {app.review_notes ? <Text>Reviewer note: {app.review_notes}</Text> : null}
      </View>
    </Card>
  );
}

function ApplyForm({ profile, onSubmitted }: { profile: Profile; onSubmitted: () => void }) {
  const [form, setForm] = useState<ApplicationForm>(EMPTY_APPLICATION);
  const [errors, setErrors] = useState<ApplicationFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof ApplicationForm) => (value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function submit() {
    const found = validateApplication(form);
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0 || !supabase || !profile.university_id) return;
    setBusy(true);
    const { error: insertError } = await supabase
      .from('active_member_applications')
      .insert(applicationInsert(form, profile.id, profile.university_id));
    setBusy(false);
    if (insertError) {
      logger.warn('Active Member application failed', insertError);
      setError(
        insertError.code === '23505'
          ? 'You already have an application in review.'
          : authErrorMessage(insertError),
      );
      return;
    }
    onSubmitted();
  }

  return (
    <>
      <Input
        label="Organization or brand"
        value={form.organizationName}
        onChangeText={set('organizationName')}
        error={errors.organizationName}
      />
      <Input
        label="Category"
        value={form.organizationCategory}
        onChangeText={set('organizationCategory')}
        hint="e.g. Student organization, Greek life, Promoter, Vendor, Content creator"
        error={errors.organizationCategory}
      />
      <Input
        label="Your role"
        value={form.roleTitle}
        onChangeText={set('roleTitle')}
        error={errors.roleTitle}
      />
      <Input
        label="What you do on campus"
        value={form.description}
        onChangeText={set('description')}
        multiline
        maxLength={2000}
        error={errors.description}
      />
      <Input
        label="Contact email (optional)"
        value={form.contactEmail}
        onChangeText={set('contactEmail')}
        autoCapitalize="none"
        keyboardType="email-address"
        error={errors.contactEmail}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Submit application" loading={busy} onPress={() => void submit()} />
    </>
  );
}

/** Spec §12: Active Members must apply and be approved before enhanced permissions activate. */
export default function ActiveMemberScreen() {
  const profile = useMyProfile();
  const userId = profile.status === 'ready' ? profile.profile.id : null;
  const apps = useQuery(
    userId ? `applications:${userId}` : null,
    () => loadMyApplications(userId ?? ''),
    'We couldn’t load your applications. Try again.',
  );
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  if (profile.status !== 'ready' || apps.status === 'idle' || apps.status === 'loading') {
    return <LoadingState message="Loading…" />;
  }
  if (apps.status === 'error') {
    return (
      <ErrorState message={apps.message} retry={{ label: 'Try again', onPress: apps.reload }} />
    );
  }

  const p = profile.profile;
  const pending = apps.data.find((a) => a.status === 'pending');

  async function withdraw(id: string) {
    if (!supabase) return;
    setWithdrawError(null);
    const { error } = await supabase
      .from('active_member_applications')
      .update({ status: 'withdrawn' })
      .eq('id', id);
    if (error) {
      logger.warn('Withdraw failed', error);
      setWithdrawError(authErrorMessage(error));
      return;
    }
    apps.reload();
  }

  return (
    <Screen keyboardAware edges={['left', 'right']}>
      <Text color="textMuted">
        Active Members can create events and posts, manage organization profiles and see analytics
        for their events. Your university reviews every application.
      </Text>
      {p.account_type === 'active_member' ? (
        <Notice
          tone="success"
          title="You’re an Active Member"
          message="Your creator tools are on."
        />
      ) : p.account_type !== 'student' ? (
        <Notice message="Active Member applications are for verified Students. Your account type already has its own permissions." />
      ) : pending ? (
        <>
          <Notice
            title="Application in review"
            message="We’ll update this page once a reviewer decides."
          />
          {withdrawError ? <Notice tone="error" message={withdrawError} /> : null}
          <Button
            label="Withdraw application"
            variant="outline"
            onPress={() => void withdraw(pending.id)}
          />
        </>
      ) : (
        <ApplyForm profile={p} onSubmitted={apps.reload} />
      )}
      {apps.data.length > 0 ? <Text variant="heading">Your applications</Text> : null}
      {apps.data.map((a) => (
        <ApplicationCard key={a.id} app={a} />
      ))}
    </Screen>
  );
}
