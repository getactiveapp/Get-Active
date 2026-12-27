import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import {
  Badge,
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
import {
  type Connection,
  listConnections,
  removeConnection,
  sharedSummary,
} from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Friend Finder matches (mutual likes). Private to the two of you; never counted or shown. */
export default function MatchesScreen() {
  const { spacing } = useTheme();
  const list = useQuery('connections', listConnections, 'We couldn’t load your matches.', {
    keepPrevious: true,
  });
  const [error, setError] = useState<string | null>(null);

  if (list.status === 'idle' || list.status === 'loading') return <LoadingState />;
  if (list.status === 'error')
    return (
      <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
    );

  function confirmRemove(c: Connection) {
    Alert.alert(
      `Remove ${c.display_name}?`,
      'They won’t be told. They can show up in Discover again.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () =>
            void removeConnection(c.connection_id)
              .then(list.reload)
              .catch((e: unknown) => {
                logger.warn('Removing match failed', e);
                setError(authErrorMessage(e));
              }),
        },
      ],
    );
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={list.reload}>
      <Text color="textMuted">
        People you liked who liked you back. Get Active doesn’t have direct messages: invite a match
        to an event and meet up there.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      {!list.data.length ? (
        <EmptyState
          icon="heart-outline"
          title="No matches yet"
          message="Like people in Social → Friend Finder. When someone likes you back, they show up here."
          action={{
            label: 'Open Friend Finder',
            onPress: () => router.push('/(tabs)/social?section=friend_finder'),
          }}
        />
      ) : (
        list.data.map((c) => (
          <Card key={c.connection_id}>
            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                <Avatar path={c.avatar_path} name={c.display_name} size={48} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{c.display_name}</Text>
                  {c.major ? (
                    <Text variant="caption" color="textMuted">
                      {c.major}
                    </Text>
                  ) : null}
                </View>
              </View>
              {c.shared_events?.length ? (
                <Badge label={`Both going to ${sharedSummary(c.shared_events, 1)}`} tone="brand" />
              ) : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Button
                  label="Invite to an event"
                  size="md"
                  fullWidth={false}
                  onPress={() =>
                    router.push({
                      pathname: '/friend-finder/invite',
                      params: { userId: c.user_id, name: c.display_name },
                    })
                  }
                />
                <Button
                  label="Profile"
                  variant="outline"
                  size="md"
                  fullWidth={false}
                  onPress={() => router.push(`/members/${c.user_id}`)}
                />
                <Button
                  label="Remove"
                  variant="ghost"
                  size="md"
                  fullWidth={false}
                  onPress={() => confirmRemove(c)}
                />
              </View>
            </View>
          </Card>
        ))
      )}
    </Screen>
  );
}
