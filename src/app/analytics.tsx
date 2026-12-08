import { AnalyticsView } from '@/components/analytics-view';
import { EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { useCampus } from '@/features/events';
import { myEventAnalytics } from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';

/** Spec §10-§14: creators track analytics and engagement for their own events. */
export default function MyAnalyticsScreen() {
  const campus = useCampus();
  const { permissions, status } = usePermissions();
  const allowed = permissions.has('analytics.view_own_events');
  const data = useQuery(
    allowed ? 'my-event-analytics' : null,
    myEventAnalytics,
    'We couldn’t load your analytics.',
    { keepPrevious: true },
  );
  if (campus.loading || status === 'loading' || status === 'idle') return <LoadingState />;
  if (!allowed) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Analytics are for event creators"
        message="Faculty, Staff, Active Members, Active Alum and University Admins see analytics for their events."
      />
    );
  }
  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <Text color="textMuted">
        Events you created, including ones hosted for your organizations.
      </Text>
      <AnalyticsView data={data.data} timeZone={campus.timeZone} />
    </Screen>
  );
}
