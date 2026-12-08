import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  eventPhase,
  formatEventWhen,
  listHostedEvents,
  listMyRegistrations,
  useCampus,
} from '@/features/events';
import { inviteToEvent } from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

async function loadEvents(userId: string): Promise<Event[]> {
  const [going, hosted] = await Promise.all([
    listMyRegistrations(userId),
    listHostedEvents(userId),
  ]);
  const byId = new Map<string, Event>();
  for (const e of [...going, ...hosted]) {
    if (e.status === 'published' && ['upcoming', 'live'].includes(eventPhase(e))) byId.set(e.id, e);
  }
  return [...byId.values()].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

/**
 * After a match: invite them to an event you're going to or hosting. They get an in-app
 * notification that opens the event. No message text (no direct messaging, spec §26).
 */
export default function InviteToEventScreen() {
  const { spacing } = useTheme();
  const { userId, name } = useLocalSearchParams<{ userId: string; name?: string }>();
  const campus = useCampus();
  const me = campus.profile?.id ?? null;
  const events = useQuery(
    me ? `invite-events:${me}` : null,
    () => loadEvents(me ?? ''),
    'We couldn’t load your events.',
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const who = name || 'your match';

  if (campus.loading || events.status === 'idle' || events.status === 'loading')
    return <LoadingState />;
  if (events.status === 'error')
    return (
      <ErrorState message={events.message} retry={{ label: 'Try again', onPress: events.reload }} />
    );
  if (!events.data.length)
    return (
      <EmptyState
        icon="calendar-outline"
        title="No upcoming events"
        message="Tap I’m Going on an event first, then invite your match to it."
        action={{ label: 'Browse events', onPress: () => router.replace('/events') }}
      />
    );

  async function send() {
    if (!picked || !userId) return;
    setSending(true);
    setError(null);
    try {
      const n = await inviteToEvent(picked, [userId]);
      setSent(
        n
          ? `Invite sent. ${who} will get a notification.`
          : `${who} already has an invite to this event.`,
      );
    } catch (e) {
      logger.warn('Event invite failed', e);
      setError(authErrorMessage(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <Screen edges={['left', 'right']}>
      <Text color="textMuted">
        Pick an event you’re going to or hosting. {who} gets a notification that opens it.
      </Text>
      <View style={{ gap: spacing.sm }}>
        {events.data.map((e) => (
          <View key={e.id} style={{ gap: spacing.xxs }}>
            <Chip
              role="radio"
              label={e.title}
              selected={picked === e.id}
              onPress={() => {
                setPicked(e.id);
                setSent(null);
              }}
            />
            <Text variant="caption" color="textMuted">
              {formatEventWhen(e.starts_at, e.ends_at, campus.timeZone)} · {e.location_name}
            </Text>
          </View>
        ))}
      </View>
      {error ? <Notice tone="error" message={error} /> : null}
      {sent ? <Notice tone="success" message={sent} /> : null}
      <Button
        label="Send invite"
        disabled={!picked}
        loading={sending}
        onPress={() => void send()}
      />
    </Screen>
  );
}
