import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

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
import { listConnections, sharePostWith } from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const MAX_RECIPIENTS = 10;

/**
 * Share a post with Friend Finder connections. They get a "Shared posts" notification
 * that opens the post. No message text: there is no direct messaging (spec §17).
 */
export default function SharePostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { spacing, colors } = useTheme();
  const connections = useQuery(
    'connections',
    listConnections,
    'We couldn’t load your connections.',
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<number | null>(null);

  if (connections.status === 'idle' || connections.status === 'loading') return <LoadingState />;
  if (connections.status === 'error')
    return (
      <ErrorState
        message={connections.message}
        retry={{ label: 'Try again', onPress: connections.reload }}
      />
    );
  const accepted = connections.data.filter((c) => c.status === 'accepted');
  if (!accepted.length) {
    return (
      <EmptyState
        icon="people-outline"
        title="No connections yet"
        message="Connect with classmates in Friend Finder to share posts with them."
      />
    );
  }

  function toggle(userId: string) {
    setPicked((p) =>
      p.includes(userId)
        ? p.filter((x) => x !== userId)
        : p.length >= MAX_RECIPIENTS
          ? p
          : [...p, userId],
    );
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      setSent(await sharePostWith(id ?? '', picked));
    } catch (e) {
      logger.warn('Sharing with connections failed', e);
      setError(authErrorMessage(e));
    } finally {
      setSending(false);
    }
  }

  if (sent !== null) {
    return (
      <Screen edges={['left', 'right']}>
        <Notice
          tone="success"
          message={
            sent === 0
              ? 'You already shared this post with them.'
              : `Shared with ${sent} ${sent === 1 ? 'person' : 'people'}.`
          }
        />
        <Button label="Done" onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen edges={['left', 'right']}>
      <Text color="textMuted">
        They’ll get a notification that opens this post. Up to {MAX_RECIPIENTS} at a time.
      </Text>
      <View style={{ gap: spacing.sm }}>
        {accepted.map((c) => {
          const on = picked.includes(c.user_id);
          return (
            <Card
              key={c.connection_id}
              onPress={() => toggle(c.user_id)}
              accessibilityLabel={`${c.display_name}${on ? ', selected' : ''}`}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                <Avatar path={c.avatar_path} name={c.display_name} size={40} />
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  {c.display_name}
                </Text>
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    borderWidth: 2,
                    borderColor: on ? colors.primary : colors.border,
                    backgroundColor: on ? colors.primary : 'transparent',
                  }}
                />
              </View>
            </Card>
          );
        })}
      </View>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label={picked.length ? `Share with ${picked.length}` : 'Choose people'}
        disabled={!picked.length}
        loading={sending}
        onPress={() => void send()}
      />
    </Screen>
  );
}
