import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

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
import { YardPhoto } from '@/components/yard/yard-photo';
import { usePermissions } from '@/features/rbac';
import {
  EXCHANGE_LABELS,
  YARD_REPORT_REASONS,
  activeRestrictions,
  liftRestriction,
  moderateListing,
  restrictMember,
  reviewQueue,
  useReloadOnFocus,
  yardErrorMessage,
  type ModerationAction,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { YardQueueRow } from '@/types/database';

const REASON_LABEL = Object.fromEntries(YARD_REPORT_REASONS.map((r) => [r.value, r.label]));
const QUEUE_LABEL: Record<string, string> = {
  reported: 'Reported',
  held: 'Held by the automated check',
  appeal: 'Appeal',
};
const RESTRICT_CHOICES: { days: number | null; label: string }[] = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: null, label: 'Permanent' },
];

async function load() {
  const [queue, restrictions] = await Promise.all([reviewQueue(), activeRestrictions()]);
  return { queue, restrictions };
}

function screeningLabels(screening: unknown): string[] {
  const s = screening as { rule?: { labels?: unknown }; ai?: { categories?: unknown } } | null;
  const out = [
    ...(Array.isArray(s?.rule?.labels) ? s.rule.labels : []),
    ...(Array.isArray(s?.ai?.categories) ? s.ai.categories : []),
  ];
  return [...new Set(out.filter((x): x is string => typeof x === 'string'))];
}

/** Spec §39–41: University Admins review held, reported and appealed listings, and restrict members. */
export default function YardReviewScreen() {
  const { spacing } = useTheme();
  const { permissions, status } = usePermissions();
  const canModerate = permissions.has('yard.moderate') || permissions.has('moderation.manage');
  const data = useQuery(
    canModerate ? 'yard-review' : null,
    load,
    'We couldn’t load the review queue.',
    { keepPrevious: true },
  );
  useReloadOnFocus(data.reload);
  const [tab, setTab] = useState<'queue' | 'restrictions'>('queue');

  if (status === 'loading' || status === 'idle') return <LoadingState />;
  if (!canModerate) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="For University Admins"
        message="Only Yard moderators can review listings."
      />
    );
  }
  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { queue, restrictions } = data.data;

  return (
    <Screen edges={['left', 'right']} keyboardAware refreshing={false} onRefresh={data.reload}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Chip
            role="radio"
            label={`Queue (${queue.length})`}
            selected={tab === 'queue'}
            onPress={() => setTab('queue')}
          />
          <Chip
            role="radio"
            label={`Restrictions (${restrictions.length})`}
            selected={tab === 'restrictions'}
            onPress={() => setTab('restrictions')}
          />
        </View>
      </ScrollView>
      {tab === 'queue' ? (
        queue.length === 0 ? (
          <EmptyState
            icon="shield-checkmark-outline"
            title="All clear"
            message="No Yard listings are waiting for review."
          />
        ) : (
          queue.map((q) => <QueueItem key={q.listing_id} item={q} onDone={data.reload} />)
        )
      ) : restrictions.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No restrictions"
          message="Nobody’s Yard access is paused."
        />
      ) : (
        restrictions.map((r) => <RestrictionItem key={r.id} r={r} onDone={data.reload} />)
      )}
    </Screen>
  );
}

function QueueItem({ item: q, onDone }: { item: YardQueueRow; onDone: () => void }) {
  const { spacing } = useTheme();
  const [note, setNote] = useState('');
  const [days, setDays] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const labels = screeningLabels(q.screening);

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (e) {
      logger.warn(`Yard moderation ${key} failed`, e);
      setError(yardErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const moderate = (action: ModerationAction) =>
    act(action, () => moderateListing(q.listing_id, action, note));

  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        <Badge
          label={QUEUE_LABEL[q.queue_reason] ?? q.queue_reason}
          tone={q.queue_reason === 'reported' ? 'brand' : 'yellow'}
        />
        <Badge label={EXCHANGE_LABELS[q.exchange_type]} tone="neutral" />
        <Badge label={q.category_name} tone="neutral" />
      </View>
      {q.photo_paths.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {q.photo_paths.map((p) => (
              <YardPhoto key={p} path={p} width={140} />
            ))}
          </View>
        </ScrollView>
      ) : null}
      <Text variant="bodyStrong" onPress={() => router.push(`/yard/${q.listing_id}`)}>
        {q.title}
      </Text>
      <Text numberOfLines={4}>{q.description}</Text>
      <Text variant="caption" color="textMuted">
        Seller: {q.seller_name} · {q.seller_strikes} {q.seller_strikes === 1 ? 'strike' : 'strikes'}{' '}
        in 30 days
        {q.seller_restricted ? ' · access paused' : ''}
      </Text>
      {q.report_count ? (
        <Text>
          {q.report_count} {q.report_count === 1 ? 'report' : 'reports'}:{' '}
          {q.report_reasons.map((r) => REASON_LABEL[r] ?? r).join(', ')}
        </Text>
      ) : null}
      {q.report_details.filter(Boolean).map((d, i) => (
        <Text key={i} color="textMuted">
          “{d}”
        </Text>
      ))}
      {labels.length ? <Text color="textMuted">Automated check: {labels.join(', ')}</Text> : null}
      {q.rejection_reason ? <Text color="textMuted">Rejected: {q.rejection_reason}</Text> : null}
      {q.appeal_note ? <Text>Appeal: “{q.appeal_note}”</Text> : null}
      <Input
        label="Note to the seller (required to remove)"
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
        style={{ minHeight: 60, textAlignVertical: 'top' }}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {q.status === 'pending_review' ? (
          <Button
            label="Approve"
            size="md"
            fullWidth={false}
            loading={busy === 'approve'}
            onPress={() => void moderate('approve')}
          />
        ) : null}
        {q.under_review ? (
          <Button
            label="Dismiss reports"
            variant="outline"
            size="md"
            fullWidth={false}
            loading={busy === 'dismiss'}
            onPress={() => void moderate('dismiss')}
          />
        ) : null}
        <Button
          label="Remove"
          variant="danger"
          size="md"
          fullWidth={false}
          loading={busy === 'remove'}
          onPress={() =>
            Alert.alert(
              'Remove this listing?',
              'It’s taken down for good, its photos are deleted, and the seller gets a strike.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Remove', style: 'destructive', onPress: () => void moderate('remove') },
              ],
            )
          }
        />
      </View>
      <Text variant="label">Pause the seller’s Yard access</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {RESTRICT_CHOICES.map((c) => (
          <Chip
            key={c.label}
            role="radio"
            label={c.label}
            selected={days === c.days}
            onPress={() => setDays(c.days)}
          />
        ))}
      </View>
      {days !== undefined ? (
        <Button
          label="Restrict seller"
          variant="outline"
          loading={busy === 'restrict'}
          onPress={() =>
            void act('restrict', () =>
              restrictMember(q.seller_id, days, note || 'Broke The Yard rules'),
            )
          }
        />
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
    </Card>
  );
}

function RestrictionItem({
  r,
  onDone,
}: {
  r: {
    id: string;
    member_name: string;
    reason: string;
    ends_at: string | null;
    automatic: boolean;
  };
  onDone: () => void;
}) {
  const { spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card style={{ gap: spacing.xs }}>
      <Text variant="bodyStrong">{r.member_name}</Text>
      <Text color="textMuted">{r.reason}</Text>
      <Text variant="caption" color="textMuted">
        {r.ends_at
          ? `Until ${new Date(r.ends_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
          : 'Permanent'}
        {r.automatic ? ' · automatic (3 strikes)' : ''}
      </Text>
      <Button
        label="Lift restriction"
        variant="outline"
        size="md"
        fullWidth={false}
        loading={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            await liftRestriction(r.id);
            onDone();
          } catch (e) {
            logger.warn('Lifting Yard restriction failed', e);
            setError(yardErrorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      />
      {error ? <Notice tone="error" message={error} /> : null}
    </Card>
  );
}
