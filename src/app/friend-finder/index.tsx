import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Alert, View } from 'react-native';

import { Avatar } from '@/components/avatar';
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
import {
  type Connection,
  listConnections,
  removeConnection,
  respondConnection,
} from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Friend Finder requests and connections. Private to you; never counted or shown to others. */
export default function ConnectionsScreen() {
  const { spacing } = useTheme();
  const list = useQuery('connections', listConnections, 'We couldn’t load your connections.', {
    keepPrevious: true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (list.status === 'idle' || list.status === 'loading') return <LoadingState />;
  if (list.status === 'error')
    return (
      <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
    );

  const incoming = list.data.filter((c) => c.status === 'pending' && c.direction === 'received');
  const sent = list.data.filter((c) => c.status === 'pending' && c.direction === 'sent');
  const connected = list.data.filter((c) => c.status === 'accepted');

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      list.reload();
    } catch (e) {
      logger.warn('Connection action failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function confirmRemove(c: Connection) {
    Alert.alert(`Remove ${c.display_name}?`, 'They won’t be told.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void run(c.connection_id, () => removeConnection(c.connection_id)),
      },
    ]);
  }

  const row = (c: Connection, actions: ReactNode) => (
    <Card key={c.connection_id}>
      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Avatar path={c.avatar_path} name={c.display_name} size={44} />
          <Text variant="bodyStrong" style={{ flex: 1 }}>
            {c.display_name}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>{actions}</View>
      </View>
    </Card>
  );

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={list.reload}>
      {error ? <Notice tone="error" message={error} /> : null}
      {!list.data.length ? (
        <EmptyState
          icon="people-outline"
          title="No connections yet"
          message="Connect with classmates who share your interests in Social → Friend Finder."
        />
      ) : null}
      {incoming.length ? <Text variant="subheading">Requests</Text> : null}
      {incoming.map((c) =>
        row(
          c,
          <>
            <Button
              label="Accept"
              size="md"
              fullWidth={false}
              loading={busy === c.connection_id}
              onPress={() =>
                void run(c.connection_id, () => respondConnection(c.connection_id, true))
              }
            />
            <Button
              label="Decline"
              variant="ghost"
              size="md"
              fullWidth={false}
              onPress={() =>
                void run(c.connection_id, () => respondConnection(c.connection_id, false))
              }
            />
          </>,
        ),
      )}
      {connected.length ? <Text variant="subheading">Connections</Text> : null}
      {connected.map((c) =>
        row(
          c,
          <>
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
          </>,
        ),
      )}
      {sent.length ? <Text variant="subheading">Sent</Text> : null}
      {sent.map((c) =>
        row(
          c,
          <Button
            label="Cancel request"
            variant="ghost"
            size="md"
            fullWidth={false}
            loading={busy === c.connection_id}
            onPress={() => void run(c.connection_id, () => removeConnection(c.connection_id))}
          />,
        ),
      )}
    </Screen>
  );
}
