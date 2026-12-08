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
import {
  type OpenReport,
  type ReportAction,
  listOpenReports,
  reportReasonLabel,
  resolveReport,
} from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Spec §15, §42, §44: University Admins review reported posts and members. */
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
        message="Reported posts and members show up here."
      />
    );
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={list.reload}>
      <Text color="textMuted">
        Posts reported by 3 or more members are hidden until you decide. Reporters’ names aren’t
        shown.
      </Text>
      {list.data.map((r) => (
        <ReportCard key={r.report_ids[0]} report={r} onDone={list.reload} />
      ))}
    </Screen>
  );
}

function ReportCard({ report, onDone }: { report: OpenReport; onDone: () => void }) {
  const { spacing } = useTheme();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReportAction | null>(null);
  const isPost = report.target_kind === 'post';

  async function act(action: ReportAction) {
    setBusy(action);
    setError(null);
    try {
      await resolveReport(report.report_ids[0] ?? '', action, note);
      onDone();
    } catch (e) {
      logger.warn('Resolving report failed', e);
      setError(authErrorMessage(e));
      setBusy(null);
    }
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          <Badge label={isPost ? 'Post' : 'Member'} tone="neutral" />
          <Badge
            label={`${report.report_count} ${report.report_count === 1 ? 'report' : 'reports'}`}
            tone="brand"
          />
          {report.post_under_review ? <Badge label="Hidden for review" tone="yellow" /> : null}
        </View>
        <Text variant="bodyStrong">
          {isPost
            ? `Post by ${report.reported_user_name ?? 'a member'}`
            : report.reported_user_name}
        </Text>
        {isPost && report.post_excerpt ? <Text>“{report.post_excerpt}”</Text> : null}
        <Text color="textMuted">{report.reasons.map(reportReasonLabel).join(' · ')}</Text>
        {report.details.map((d, i) => (
          <Text key={i} variant="caption" color="textMuted">
            “{d}”
          </Text>
        ))}
        <Input
          label={isPost ? 'Note to the author (needed to remove)' : 'Note (needed to resolve)'}
          value={note}
          onChangeText={setNote}
          maxLength={500}
        />
        {error ? <Notice tone="error" message={error} /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {isPost && report.post_id ? (
            <Button
              label="Remove post"
              variant="danger"
              size="md"
              fullWidth={false}
              loading={busy === 'remove_post'}
              onPress={() => void act('remove_post')}
            />
          ) : null}
          {!isPost ? (
            <Button
              label="Mark resolved"
              size="md"
              fullWidth={false}
              loading={busy === 'resolve'}
              onPress={() => void act('resolve')}
            />
          ) : null}
          <Button
            label="Dismiss"
            variant="outline"
            size="md"
            fullWidth={false}
            loading={busy === 'dismiss'}
            onPress={() => void act('dismiss')}
          />
        </View>
      </View>
    </Card>
  );
}
