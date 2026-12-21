import { router } from 'expo-router';
import { View } from 'react-native';

import { NavRow } from '@/components/admin/parts';
import { EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { QUEUE_KEYS, QUEUE_META, fetchDashboardOverview, openQueueTotal } from '@/features/admin';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/**
 * Spec §15 "Moderate content and The Yard", §42 "Posts and reports", "Moderation", §44: one
 * place that gathers every review queue. Each count comes from the server only when the viewer
 * holds that queue's permission; the queues themselves still check it again.
 */
export default function ModerationHubScreen() {
  const { spacing } = useTheme();
  const data = useQuery('moderation-hub', fetchDashboardOverview, 'We couldn’t load the queues.', {
    keepPrevious: true,
  });
  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  const keys = QUEUE_KEYS.filter((k) => data.data.queues[k] !== null);
  if (!keys.length)
    return (
      <EmptyState
        icon="shield-outline"
        title="No moderation queues"
        message="Your account doesn’t moderate anything at your school."
      />
    );
  const total = openQueueTotal(data.data.queues);
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <Text color="textMuted">
        {total
          ? `${total} ${total === 1 ? 'item is' : 'items are'} waiting for a decision.`
          : 'Nothing is waiting. Nice work.'}
      </Text>
      <View style={{ gap: spacing.sm }}>
        {keys.map((k) => (
          <NavRow
            key={k}
            icon={QUEUE_META[k].icon}
            label={QUEUE_META[k].label}
            hint={QUEUE_META[k].hint}
            count={data.data.queues[k]}
            onPress={() => router.push(QUEUE_META[k].route as never)}
          />
        ))}
      </View>
      {data.data.queues.content_reports !== null &&
      data.data.queues.content_reports !== undefined ? (
        <NavRow
          icon="shield-outline"
          label="Posts waiting for review"
          hint="Approve or reject posts held by the safety check"
          onPress={() => router.push('/admin/post-review' as never)}
        />
      ) : null}
      <Text variant="caption" color="textMuted">
        Decisions are recorded in the audit log with your name and reason.
      </Text>
    </Screen>
  );
}
