import { useLocalSearchParams } from 'expo-router';

import { AnalyticsView } from '@/components/analytics-view';
import { ErrorState, LoadingState, Screen } from '@/components/ui';
import { useCampus } from '@/features/events';
import { organizationAnalytics } from '@/features/organizations';
import { useQuery } from '@/lib/use-query';

export default function OrganizationAnalyticsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const data = useQuery(
    id ? `organization-analytics:${id}` : null,
    () => organizationAnalytics(id ?? ''),
    'We couldn’t load analytics. Only the organization’s managers can see them.',
    { keepPrevious: true },
  );
  if (campus.loading || data.status === 'idle' || data.status === 'loading')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <AnalyticsView data={data.data} timeZone={campus.timeZone} />
    </Screen>
  );
}
