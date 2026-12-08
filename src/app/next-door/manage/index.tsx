import { router } from 'expo-router';
import { View } from 'react-native';

import { UniversityAvatar } from '@/components/next-door/parts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  Text,
} from '@/components/ui';
import { listManagedNearby } from '@/features/next-door';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** University Admins: the neighboring schools shown in Next Door, and their event listings. */
export default function ManageNearbyScreen() {
  const { spacing } = useTheme();
  const { permissions, status } = usePermissions();
  const canManage = permissions.has('university.manage_settings');
  const list = useQuery(
    canManage ? 'manage-nearby' : null,
    listManagedNearby,
    'We couldn’t load nearby schools.',
    { keepPrevious: true },
  );

  if (status === 'idle' || status === 'loading') return <LoadingState />;
  if (!canManage)
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="University Admins only"
        message="Only University Admins manage the schools in Next Door."
      />
    );
  if (list.status === 'idle' || list.status === 'loading') return <LoadingState />;
  if (list.status === 'error')
    return (
      <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
    );

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={list.reload}>
      <Text color="textMuted">
        Members see these schools in Social → Next Door, sorted by distance from your campus. Every
        other Get Active school is listed automatically. Add a nearby school that isn’t on Get
        Active and post its events yourself with a link to the school’s event page.
      </Text>
      <Button label="Add a nearby school" onPress={() => router.push('/next-door/manage/school')} />
      {!list.data.length ? (
        <EmptyState icon="school-outline" title="No nearby schools yet" />
      ) : (
        list.data.map((n) => (
          <Card key={n.id}>
            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                <UniversityAvatar name={n.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{n.name}</Text>
                  <Text variant="caption" color="textMuted">
                    {[n.city, n.state].filter(Boolean).join(', ') || 'No city set'} ·{' '}
                    {Number(n.latitude).toFixed(4)}, {Number(n.longitude).toFixed(4)}
                  </Text>
                </View>
              </View>
              {n.linked_university_id ? <Badge label="On Get Active" tone="green" /> : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button
                  label="Edit"
                  variant="outline"
                  size="md"
                  fullWidth={false}
                  onPress={() =>
                    router.push({ pathname: '/next-door/manage/school', params: { id: n.id } })
                  }
                />
                <Button
                  label="Event listings"
                  variant="ghost"
                  size="md"
                  fullWidth={false}
                  onPress={() =>
                    router.push({
                      pathname: '/next-door/manage/listings',
                      params: { nearbyId: n.id },
                    })
                  }
                />
              </View>
            </View>
          </Card>
        ))
      )}
    </Screen>
  );
}
