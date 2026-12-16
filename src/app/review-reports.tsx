import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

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
import { formatEventDay, formatEventTime, useCampus } from '@/features/events';
import {
  ACTION_LABELS,
  type ModerationAction,
  NOTE_MAX,
  SUSPEND_OPTIONS,
  actionsFor,
  moderateReport,
  targetLabel,
  validateDecision,
} from '@/features/safety';
import { type OpenReport, listOpenReports, reportReasonLabel } from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/**
 * Spec §15, §42, §44, §56: University Admins review reported posts, members, events and HYPE MAN
 * replies. Every decision except Dismiss needs a note; decisions can pause the member's account
 * and are written to the audit log. Reporters are told the outcome, never who decided.
 */
export default function ReviewReportsScreen() {
  const list = useQuery('open-reports', listOpenReports, 'We couldn’t load reports.', {
    keepPrevious: true,
  });
  if (list.status === 'idle' || list.status === 'loading') return <LoadingState />;
  if (list.status === 'error')
    return (
      <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
    );
  if (!list.data.length)
    return (
      <EmptyState
        icon="shield-checkmark-outline"
        title="No open reports"
        message="Reported posts, members, events and HYPE MAN replies show up here."
      />
    );
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={list.reload}>
      <Text color="textMuted">
        Posts and events reported by 3 or more members are hidden until you decide. Reporters’ names
        aren’t shown.
      </Text>
      {list.data.map((r) => (
        <ReportCard key={r.report_ids[0]} report={r} onDone={list.reload} />
      ))}
    </Screen>
  );
}

function title(r: OpenReport): string {
  switch (r.target_kind) {
    case 'post':
      return `Post by ${r.reported_user_name ?? 'a member'}`;
    case 'event':
      return r.event_title ?? 'Event';
    case 'hype_man_reply':
      return 'HYPE MAN reply';
    default:
      return r.reported_user_name ?? 'Member';
  }
}

function ReportCard({ report, onDone }: { report: OpenReport; onDone: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const campus = useCampus();
  const [note, setNote] = useState('');
  const [suspend, setSuspend] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ModerationAction | null>(null);
  const hasMember = Boolean(report.reported_user_id) && !report.reported_user_is_admin;
  const canSuspend = hasMember && !report.reported_user_suspended;
  const actions = actionsFor(report.target_kind, hasMember);

  async function act(action: ModerationAction) {
    const days = action === 'dismiss' || !canSuspend ? null : suspend;
    const invalid = validateDecision(action, note, days, hasMember);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(action);
    setError(null);
    try {
      await moderateReport(report.report_ids[0] ?? '', action, note, days);
      onDone();
    } catch (e) {
      logger.warn('Moderating report failed', e);
      setError(authErrorMessage(e));
      setBusy(null);
    }
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }} testID={`report-${report.target_kind}`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Badge label={targetLabel(report.target_kind)} tone="dark" />
          <Badge
            label={`${report.report_count} ${report.report_count === 1 ? 'report' : 'reports'}`}
            tone="brand"
          />
          {report.post_under_review ? <Badge label="Hidden for review" tone="yellow" /> : null}
          {report.reported_user_suspended ? <Badge label="Account paused" tone="orange" /> : null}
          {report.prior_actions_90d ? (
            <Badge
              label={`${report.prior_actions_90d} earlier ${report.prior_actions_90d === 1 ? 'action' : 'actions'} (90 days)`}
              tone="neutral"
            />
          ) : null}
        </View>
        <Text variant="bodyStrong">{title(report)}</Text>
        {report.target_kind === 'event' ? (
          <Text color="textMuted">
            {report.event_starts_at
              ? `${formatEventDay(new Date(report.event_starts_at), campus.timeZone)} · ${formatEventTime(new Date(report.event_starts_at), campus.timeZone)}`
              : ''}
            {report.reported_user_name ? ` · Host: ${report.reported_user_name}` : ''}
            {report.event_status === 'cancelled' ? ' · Cancelled' : ''}
          </Text>
        ) : null}
        {report.post_excerpt ? <Text>“{report.post_excerpt}”</Text> : null}
        {report.target_kind === 'hype_man_reply' && report.context_excerpt ? (
          <Text variant="caption" color="textMuted">
            {report.context_excerpt}
          </Text>
        ) : null}
        <Text color="textMuted">{report.reasons.map(reportReasonLabel).join(' · ')}</Text>
        {report.details.map((d, i) => (
          <Text key={i} variant="caption" color="textMuted">
            “{d}”
          </Text>
        ))}
        {report.target_kind === 'event' && report.event_id ? (
          <Button
            label="Open event"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={() => router.push(`/events/${report.event_id}` as never)}
          />
        ) : null}
        <Input
          label={
            hasMember
              ? 'Note (the member sees it; needed except to dismiss)'
              : 'Reason for your decision (needed except to dismiss)'
          }
          value={note}
          onChangeText={setNote}
          maxLength={NOTE_MAX}
          multiline
        />
        {canSuspend ? (
          <View style={{ gap: spacing.xs }}>
            <Text variant="label">Pause {report.reported_user_name ?? 'the member'}’s account</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              {SUSPEND_OPTIONS.map((o) => {
                const selected = suspend === o.value;
                return (
                  <Pressable
                    key={o.label}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => setSuspend(o.value)}
                    hitSlop={{ top: 6, bottom: 6 }}
                    style={{
                      paddingHorizontal: spacing.md,
                      paddingVertical: spacing.xs,
                      borderRadius: radius.pill,
                      borderWidth: 1,
                      borderColor: selected ? colors.brand : colors.border,
                      backgroundColor: selected ? colors.brandSoft : 'transparent',
                      minHeight: 36,
                      justifyContent: 'center',
                    }}
                  >
                    <Text variant="caption" color={selected ? 'brand' : 'text'}>
                      {o.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : report.reported_user_is_admin ? (
          <Text variant="caption" color="textMuted">
            University Admins can’t be suspended here.
          </Text>
        ) : null}
        {error ? <Notice tone="error" message={error} /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {actions.map((a) => (
            <Button
              key={a}
              label={ACTION_LABELS[a]}
              variant={
                a === 'remove_post' || a === 'cancel_event'
                  ? 'danger'
                  : a === 'dismiss'
                    ? 'outline'
                    : 'primary'
              }
              size="md"
              fullWidth={false}
              loading={busy === a}
              disabled={busy !== null && busy !== a}
              onPress={() => void act(a)}
            />
          ))}
        </View>
      </View>
    </Card>
  );
}
