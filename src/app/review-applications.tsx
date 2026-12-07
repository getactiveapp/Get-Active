import { useState } from 'react';
import { View } from 'react-native';

import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Database } from '@/types/database';

type PendingApp =
  Database['public']['Functions']['list_pending_active_member_applications']['Returns'][number];

async function loadApplications(): Promise<PendingApp[]> {
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase.rpc('list_pending_active_member_applications');
  if (error) throw error;
  return data;
}

function ApplicationReview({ app, onDone }: { app: PendingApp; onDone: () => void }) {
  const { spacing } = useTheme();
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function review(approve: boolean) {
    if (!supabase) return;
    if (!approve && notes.trim().length === 0) {
      setError('Add a short note so the applicant knows why.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('review_active_member_application', {
      p_application_id: app.application_id,
      p_approve: approve,
      p_notes: notes.trim() || undefined,
    });
    setBusy(false);
    if (rpcError) {
      logger.warn('Application review failed', rpcError);
      setError(authErrorMessage(rpcError));
      return;
    }
    onDone();
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="bodyStrong">{app.organization_name}</Text>
        <Text color="textMuted">
          {app.organization_category} · {app.applicant_role_title}
        </Text>
        <Text>{app.description}</Text>
        <Text color="textMuted" selectable>
          {app.applicant_name} · {app.applicant_email}
          {app.contact_email ? ` · contact ${app.contact_email}` : ''}
        </Text>
        <Input
          label="Note (required to decline)"
          value={notes}
          onChangeText={setNotes}
          maxLength={2000}
        />
        {error ? <Notice tone="error" message={error} /> : null}
        <Button label="Approve" loading={busy} onPress={() => void review(true)} />
        <Button
          label="Decline"
          variant="outline"
          disabled={busy}
          onPress={() => void review(false)}
        />
      </View>
    </Card>
  );
}

/** Reviewers holding applications.review_active_member (spec §10, §12). */
export default function ReviewApplicationsScreen() {
  const permissions = usePermissions();
  const allowed =
    permissions.status === 'ready' &&
    permissions.permissions.has('applications.review_active_member');
  const apps = useQuery(
    allowed ? 'pending-applications' : null,
    loadApplications,
    'We couldn’t load applications.',
  );

  if (permissions.status === 'idle' || permissions.status === 'loading') return <LoadingState />;
  if (!allowed) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Not available"
        message="You don’t have permission to review applications."
      />
    );
  }
  if (apps.status === 'idle' || apps.status === 'loading') return <LoadingState />;
  if (apps.status === 'error') {
    return (
      <ErrorState message={apps.message} retry={{ label: 'Try again', onPress: apps.reload }} />
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={apps.reload}>
      {apps.data.length === 0 ? (
        <EmptyState
          icon="checkmark-done-outline"
          title="All caught up"
          message="No applications are waiting."
        />
      ) : (
        apps.data.map((a) => (
          <ApplicationReview key={a.application_id} app={a} onDone={apps.reload} />
        ))
      )}
    </Screen>
  );
}
