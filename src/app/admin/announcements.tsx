import { useState } from 'react';
import { View } from 'react-native';

import { StatGrid, StatTile } from '@/components/admin/parts';
import { Chip } from '@/components/chip';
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
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  AUDIENCE_CHOICES,
  audienceLabel,
  formatAnnouncementDate,
  listAdminAnnouncements,
  sendAnnouncement,
  validateAnnouncement,
  withdrawAnnouncement,
  type AdminAnnouncement,
} from '@/features/announcements';
import { authErrorMessage } from '@/features/auth';
import { useCampus } from '@/features/events';
import { fetchPushDeliverySummary, pushErrorLabel } from '@/features/push';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AccountType } from '@/types/database';

/**
 * Spec §32 university announcements, for people with announcements.send (University Admins, or
 * Faculty / Staff an admin granted it to). The database checks the permission, the daily limit
 * and writes the audit log; this screen only shapes the request.
 */
export default function AdminAnnouncementsScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const timeZone = campus.university?.timezone ?? 'America/New_York';
  const permissions = usePermissions();
  const canSend = permissions.permissions.has('announcements.send');
  const canSeeDelivery = canSend || permissions.permissions.has('university.manage_settings');
  const history = useQuery(
    canSend ? 'admin-announcements' : null,
    listAdminAnnouncements,
    'We couldn’t load announcements.',
  );
  const delivery = useQuery(
    canSeeDelivery ? 'push-delivery:7' : null,
    () => fetchPushDeliverySummary(7),
    'We couldn’t load push delivery.',
  );
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<AccountType[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  if (permissions.status === 'loading') return <LoadingState />;
  if (!canSend) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Not available"
        message="Only University Admins, or people they authorize, can send announcements."
      />
    );
  }

  function toggleAudience(type: AccountType) {
    setReviewing(false);
    setAudience((a) => (a.includes(type) ? a.filter((t) => t !== type) : [...a, type]));
  }

  function review() {
    setSent(null);
    const problem = validateAnnouncement(title, body);
    setError(problem);
    if (!problem) setReviewing(true);
  }

  async function send() {
    setError(null);
    setSending(true);
    try {
      const result = await sendAnnouncement(title, body, audience);
      setSent(`Sent to ${result.recipients} ${result.recipients === 1 ? 'person' : 'people'}.`);
      setTitle('');
      setBody('');
      setAudience([]);
      setReviewing(false);
      history.reload();
    } catch (e) {
      logger.warn('Sending an announcement failed', e);
      setError(authErrorMessage(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Text color="textMuted">
        Official announcements go to everyone you pick at {campus.university?.name ?? 'your school'}
        , in the app and as a push (if they allow it). Every announcement is recorded in the audit
        log.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      {sent ? <Notice tone="success" message={sent} /> : null}

      <Card style={{ gap: spacing.md }}>
        <Text variant="subheading">New announcement</Text>
        <Input
          label="Title"
          value={title}
          maxLength={ANNOUNCEMENT_TITLE_MAX}
          onChangeText={(v) => {
            setTitle(v);
            setReviewing(false);
          }}
          placeholder="e.g. Campus closed Tuesday for snow"
        />
        <Input
          label="Message"
          value={body}
          multiline
          maxLength={ANNOUNCEMENT_BODY_MAX}
          hint={`${body.trim().length}/${ANNOUNCEMENT_BODY_MAX}`}
          onChangeText={(v) => {
            setBody(v);
            setReviewing(false);
          }}
          style={{ minHeight: 110, textAlignVertical: 'top' }}
        />
        <Text variant="label">Send to</Text>
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          accessibilityLabel="Announcement audience"
        >
          <Chip
            label="Everyone"
            role="checkbox"
            selected={audience.length === 0}
            onPress={() => {
              setReviewing(false);
              setAudience([]);
            }}
          />
          {AUDIENCE_CHOICES.map((c) => (
            <Chip
              key={c.type}
              label={c.label}
              role="checkbox"
              selected={audience.includes(c.type)}
              onPress={() => toggleAudience(c.type)}
            />
          ))}
        </View>
        {reviewing ? (
          <View style={{ gap: spacing.sm }}>
            <Notice
              tone="brand"
              title="Ready to send?"
              message={`“${title.trim()}” goes to ${audienceLabel(audience)} right away. You can withdraw it later, but people may already have seen it.`}
            />
            <Button label="Send now" loading={sending} onPress={() => void send()} />
            <Button label="Keep editing" variant="ghost" onPress={() => setReviewing(false)} />
          </View>
        ) : (
          <Button label="Review" onPress={review} />
        )}
      </Card>

      {delivery.status === 'ready' ? <DeliveryCard summary={delivery.data} /> : null}
      {delivery.status === 'error' ? <Notice tone="error" message={delivery.message} /> : null}

      <Text variant="subheading">Sent</Text>
      {history.status === 'loading' || history.status === 'idle' ? <LoadingState /> : null}
      {history.status === 'error' ? (
        <ErrorState
          message={history.message}
          retry={{ label: 'Try again', onPress: history.reload }}
        />
      ) : null}
      {history.status === 'ready' && history.data.length === 0 ? (
        <Text color="textMuted">No announcements yet.</Text>
      ) : null}
      {history.status === 'ready'
        ? history.data.map((a) => (
            <HistoryItem key={a.id} item={a} timeZone={timeZone} onChanged={history.reload} />
          ))
        : null}
    </Screen>
  );
}

function DeliveryCard({
  summary,
}: {
  summary: Awaited<ReturnType<typeof fetchPushDeliverySummary>>;
}) {
  const { spacing } = useTheme();
  const s = summary.statuses;
  return (
    <Card style={{ gap: spacing.sm }}>
      <Text variant="subheading">Push delivery, last {summary.days} days</Text>
      <StatGrid>
        <StatTile
          label="Phones with push"
          value={String(summary.devices.ios + summary.devices.android)}
        />
        <StatTile label="Delivered" value={String(s.delivered ?? 0)} />
        <StatTile
          label="Waiting"
          value={String((s.pending ?? 0) + (s.sending ?? 0) + (s.sent ?? 0))}
        />
        <StatTile label="Failed" value={String(s.failed ?? 0)} />
      </StatGrid>
      {summary.errors.map((e) => (
        <Text key={e.error} variant="caption" color="textMuted">
          {e.count} × {pushErrorLabel(e.error)}
        </Text>
      ))}
      <Text variant="caption" color="textMuted">
        Totals for your school only. Not delivered pushes still appear in the app.
      </Text>
    </Card>
  );
}

function HistoryItem({
  item,
  timeZone,
  onChanged,
}: {
  item: AdminAnnouncement;
  timeZone: string;
  onChanged: () => void;
}) {
  const { spacing } = useTheme();
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function withdraw() {
    setError(null);
    setBusy(true);
    try {
      await withdrawAnnouncement(item.id, reason);
      onChanged();
    } catch (e) {
      logger.warn('Withdrawing an announcement failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ gap: spacing.xs }}>
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}
      >
        <Text variant="caption" color="textMuted">
          {formatAnnouncementDate(item.createdAt, timeZone)}
          {item.authorName ? ` · ${item.authorName}` : ''}
        </Text>
        {item.withdrawnAt ? <Badge label="Withdrawn" tone="neutral" /> : null}
      </View>
      <Text variant="bodyStrong">{item.title}</Text>
      <Text numberOfLines={3}>{item.body}</Text>
      <Text variant="caption" color="textMuted">
        {audienceLabel(item.audience)} · {item.recipientCount} reached · {item.openedCount} opened ·{' '}
        {item.push.delivered} pushes delivered
        {item.push.failed ? `, ${item.push.failed} failed` : ''}
      </Text>
      {item.withdrawnAt && item.withdrawReason ? (
        <Text variant="caption" color="textMuted">
          Withdrawn: {item.withdrawReason}
        </Text>
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      {!item.withdrawnAt && !withdrawing ? (
        <Button label="Withdraw" variant="ghost" onPress={() => setWithdrawing(true)} />
      ) : null}
      {withdrawing ? (
        <View style={{ gap: spacing.sm }}>
          <Input
            label="Reason (saved in the audit log)"
            value={reason}
            onChangeText={setReason}
            maxLength={300}
          />
          <Button
            label="Withdraw announcement"
            variant="danger"
            loading={busy}
            disabled={reason.trim().length < 3}
            onPress={() => void withdraw()}
          />
          <Button label="Cancel" variant="ghost" onPress={() => setWithdrawing(false)} />
        </View>
      ) : null}
    </Card>
  );
}
