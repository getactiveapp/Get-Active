import { useState } from 'react';
import { View } from 'react-native';

import {
  Badge,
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
import { ACCOUNT_TYPE_LABELS, usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Database } from '@/types/database';

type Pending = Database['public']['Functions']['list_pending_affiliations']['Returns'][number];

async function loadPending(): Promise<Pending[]> {
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase.rpc('list_pending_affiliations');
  if (error) throw error;
  return data;
}

function PendingCard({ item, onDone }: { item: Pending; onDone: () => void }) {
  const { spacing } = useTheme();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function review(approve: boolean) {
    if (!supabase) return;
    if (!approve && note.trim().length === 0) {
      setError('Add a short note so they know why.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('review_affiliation', {
      p_user_id: item.user_id,
      p_approve: approve,
      p_note: note.trim() || undefined,
    });
    setBusy(false);
    if (rpcError) {
      logger.warn('Affiliation review failed', rpcError);
      setError(authErrorMessage(rpcError));
      return;
    }
    onDone();
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="bodyStrong">{item.display_name}</Text>
        <Badge label={ACCOUNT_TYPE_LABELS[item.account_type]} tone="blue" />
        <Text selectable>{item.email}</Text>
        {item.job_title ? <Text color="textMuted">{item.job_title}</Text> : null}
        {item.graduation_year ? (
          <Text color="textMuted">Class of {item.graduation_year}</Text>
        ) : null}
        <Input
          label="Note (required to decline)"
          value={note}
          onChangeText={setNote}
          maxLength={500}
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

/** University Admins confirm Faculty, Staff and Alumni affiliations (spec §10, §11, §13). */
export default function ReviewAccountsScreen() {
  const permissions = usePermissions();
  const allowed = permissions.status === 'ready' && permissions.permissions.has('users.manage');
  const pending = useQuery(
    allowed ? 'pending-affiliations' : null,
    loadPending,
    'We couldn’t load accounts waiting for review.',
  );

  if (permissions.status === 'idle' || permissions.status === 'loading') {
    return <LoadingState />;
  }
  if (!allowed) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Not available"
        message="Only University Admins can verify accounts."
      />
    );
  }
  if (pending.status === 'idle' || pending.status === 'loading') return <LoadingState />;
  if (pending.status === 'error') {
    return (
      <ErrorState
        message={pending.message}
        retry={{ label: 'Try again', onPress: pending.reload }}
      />
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={pending.reload}>
      {pending.data.length === 0 ? (
        <EmptyState
          icon="checkmark-done-outline"
          title="All caught up"
          message="No accounts are waiting for review."
        />
      ) : (
        pending.data.map((item) => (
          <PendingCard key={item.user_id} item={item} onDone={pending.reload} />
        ))
      )}
    </Screen>
  );
}
