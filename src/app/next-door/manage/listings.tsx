import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { formatEventWhen, useCampus } from '@/features/events';
import { cancelExternalEvent, getManagedNearby, listExternalEvents } from '@/features/next-door';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load(nearbyId: string) {
  const [school, events] = await Promise.all([
    getManagedNearby(nearbyId),
    listExternalEvents(nearbyId),
  ]);
  return { school, events };
}

/** Admin-posted listings for a neighboring school that isn't (or doesn't share) on Get Active. */
export default function ExternalListingsScreen() {
  const { spacing } = useTheme();
  const { nearbyId } = useLocalSearchParams<{ nearbyId: string }>();
  const campus = useCampus();
  const data = useQuery(
    nearbyId ? `external-listings:${nearbyId}` : null,
    () => load(nearbyId ?? ''),
    'We couldn’t load the listings.',
    { keepPrevious: true },
  );
  const [error, setError] = useState<string | null>(null);

  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error' || !data.data.school)
    return (
      <ErrorState
        message={data.status === 'error' ? data.message : 'That school was removed.'}
        retry={{ label: 'Try again', onPress: data.reload }}
      />
    );
  const { school, events } = data.data;

  function confirmCancel(id: string, title: string) {
    Alert.alert(`Remove “${title}”?`, 'It disappears from Next Door right away.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void cancelExternalEvent(id)
            .then(data.reload)
            .catch((e: unknown) => {
              logger.warn('Removing listing failed', e);
              setError(authErrorMessage(e));
            }),
      },
    ]);
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <Text variant="subheading">{school.name}</Text>
      <Text color="textMuted">
        Add events happening at {school.name} with a link to the school’s own event page. Students
        see them in Next Door with a banner saying they’re external.
      </Text>
      <Button
        label="Add an event listing"
        onPress={() =>
          router.push({ pathname: '/next-door/manage/listing', params: { nearbyId: school.id } })
        }
      />
      {error ? <Notice tone="error" message={error} /> : null}
      {!events.length ? (
        <EmptyState icon="calendar-outline" title="No upcoming listings" />
      ) : (
        events.map((e) => (
          <Card key={e.id}>
            <View style={{ gap: spacing.xs }}>
              <Text variant="bodyStrong">{e.title}</Text>
              <Text variant="caption" color="textMuted">
                {formatEventWhen(e.starts_at, e.ends_at, campus.timeZone)} · {e.location_name}
              </Text>
              <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
                <Button
                  label="Edit"
                  variant="outline"
                  size="md"
                  fullWidth={false}
                  onPress={() =>
                    router.push({
                      pathname: '/next-door/manage/listing',
                      params: { nearbyId: school.id, id: e.id },
                    })
                  }
                />
                <Button
                  label="Remove"
                  variant="ghost"
                  size="md"
                  fullWidth={false}
                  onPress={() => confirmCancel(e.id, e.title)}
                />
              </View>
            </View>
          </Card>
        ))
      )}
    </Screen>
  );
}
