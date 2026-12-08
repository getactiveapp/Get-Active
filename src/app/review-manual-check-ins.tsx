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
import {
  listPendingManualCheckIns,
  MANUAL_REASON_LABELS,
  reviewManualCheckIn,
  type ManualReason,
  type PendingManualCheckIn,
} from '@/features/attendance';
import { authErrorMessage } from '@/features/auth';
import { formatEventDay, formatEventTime, useCampus } from '@/features/events';
import { ACCOUNT_TYPE_LABELS, usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

function PendingCard({
  item,
  timeZone,
  onDone,
}: {
  item: PendingManualCheckIn;
  timeZone: string;
  onDone: () => void;
}) {
  const { spacing } = useTheme();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sameEmail =
    item.account_email !== null &&
    item.student_email !== null &&
    item.account_email.toLowerCase() === item.student_email.toLowerCase();

  async function review(approve: boolean) {
    if (!approve && note.trim().length < 3) {
      setError('Add a short reason so they know why (at least 3 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await reviewManualCheckIn(item.attendance_id, approve, note.trim() || undefined);
      onDone();
    } catch (e) {
      logger.warn('Manual check-in review failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const start = new Date(item.event_starts_at);
  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="bodyStrong">{item.event_title}</Text>
        <Text variant="caption" color="textMuted">
          {formatEventDay(start, timeZone)} at {formatEventTime(start, timeZone)}
        </Text>
        <Badge label="Unverified: no location" tone="yellow" />
        <Text variant="label">Typed in the form</Text>
        <Text selectable>
          {item.full_name}, class of {item.class_year}
        </Text>
        <Text selectable>{item.student_email}</Text>
        <Text variant="label">Their account</Text>
        <Text selectable>
          {item.display_name} · {ACCOUNT_TYPE_LABELS[item.account_type]}
        </Text>
        <Text selectable>{item.account_email}</Text>
        <Text variant="caption" color={sameEmail ? 'textMuted' : 'danger'}>
          {sameEmail
            ? 'The email matches their account.'
            : 'The email differs from their account email (normal for alumni).'}
        </Text>
        {item.reason ? (
          <Text variant="caption" color="textMuted">
            Why: {MANUAL_REASON_LABELS[item.reason as ManualReason] ?? item.reason}
          </Text>
        ) : null}
        <Input
          label="Reason (required to reject; shared with the member)"
          value={note}
          onChangeText={setNote}
          maxLength={300}
        />
        {error ? <Notice tone="error" message={error} /> : null}
        <Button label="Approve" loading={busy} onPress={() => void review(true)} />
        <Button
          label="Reject"
          variant="outline"
          disabled={busy}
          onPress={() => void review(false)}
        />
      </View>
    </Card>
  );
}

/**
 * University Admins approve or reject check-ins members sent without location.
 * The database refuses anyone else; hosts can see a flag on their event but not decide.
 */
export default function ReviewManualCheckInsScreen() {
  const permissions = usePermissions();
  const campus = useCampus();
  const allowed = permissions.status === 'ready' && permissions.permissions.has('roles.manage');
  const pending = useQuery(
    allowed ? 'pending-manual-check-ins' : null,
    listPendingManualCheckIns,
    'We couldn’t load check-ins waiting for review.',
  );

  if (permissions.status === 'idle' || permissions.status === 'loading' || campus.loading) {
    return <LoadingState />;
  }
  if (!allowed) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Not available"
        message="Only University Admins can review manual check-ins."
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
          message="No manual check-ins are waiting for review."
        />
      ) : (
        pending.data.map((item) => (
          <PendingCard
            key={item.attendance_id}
            item={item}
            timeZone={campus.timeZone}
            onDone={pending.reload}
          />
        ))
      )}
    </Screen>
  );
}
