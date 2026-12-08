import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Chip } from '@/components/chip';
import { Badge, Button, Card, EmptyState, LoadingState, Notice, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { loadInterestCatalog, loadMemberInterests } from '@/features/interests';
import {
  type FriendFinderMatch,
  listConnections,
  loadFriendFinderSettings,
  loadMatches,
  requestConnection,
  sharedSummary,
} from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function loadPanel(userId: string) {
  const [settings, connections, catalog, mine] = await Promise.all([
    loadFriendFinderSettings(userId),
    listConnections(),
    loadInterestCatalog(),
    loadMemberInterests(userId),
  ]);
  return {
    settings,
    incoming: connections.filter((c) => c.status === 'pending' && c.direction === 'received'),
    myInterests: catalog.filter((i) => mine.includes(i.key)),
  };
}

/** Spec §24: campus discovery by shared interests. Opt-in, mutual, no location. */
export function FriendFinderPanel({ userId, refreshKey }: { userId: string; refreshKey: number }) {
  const { spacing } = useTheme();
  const panel = useQuery(
    `friend-finder:${userId}:${refreshKey}`,
    () => loadPanel(userId),
    'We couldn’t load Friend Finder. Pull to try again.',
    { keepPrevious: true },
  );
  const [interest, setInterest] = useState<string | null>(null);
  const on = panel.status === 'ready' && panel.data.settings?.discoverable === true;
  const matches = useQuery(
    on ? `matches:${interest ?? ''}:${refreshKey}` : null,
    () => loadMatches(interest),
    'We couldn’t load classmates. Pull to try again.',
    { keepPrevious: true },
  );
  const [status, setStatus] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  if (panel.status === 'idle' || panel.status === 'loading') return <LoadingState />;
  if (panel.status === 'error') return <Notice tone="error" message={panel.message} />;
  const { incoming, myInterests } = panel.data;

  if (!on) {
    return (
      <Card>
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Find classmates who share your interests</Text>
          <Text color="textMuted">
            Friend Finder is off until you turn it on. Only classmates who also turned it on can see
            you, and only your name, photo, shared interests and a short intro. Never your email or
            location. There are no followers: connections are mutual and private.
          </Text>
          <Button
            label="Turn on Friend Finder"
            onPress={() => router.push('/friend-finder/settings')}
          />
        </View>
      </Card>
    );
  }

  async function connect(m: FriendFinderMatch) {
    setError(null);
    try {
      const result = await requestConnection(m.user_id);
      setStatus((s) => ({ ...s, [m.user_id]: result === 'accepted' ? 'connected' : 'requested' }));
    } catch (e) {
      logger.warn('Connection request failed', e);
      setError(authErrorMessage(e));
    }
  }

  return (
    <View style={{ gap: spacing.md }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label={incoming.length ? `Requests (${incoming.length})` : 'Connections'}
          variant={incoming.length ? 'primary' : 'outline'}
          size="md"
          fullWidth={false}
          onPress={() => router.push('/friend-finder')}
        />
        <Button
          label="Privacy"
          variant="ghost"
          size="md"
          fullWidth={false}
          onPress={() => router.push('/friend-finder/settings')}
        />
      </View>
      {myInterests.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
          <View style={{ flexDirection: 'row', gap: spacing.sm, paddingRight: spacing.lg }}>
            <Chip
              role="radio"
              label="All shared"
              selected={!interest}
              onPress={() => setInterest(null)}
            />
            {myInterests.map((i) => (
              <Chip
                key={i.key}
                role="radio"
                label={i.label}
                selected={interest === i.key}
                onPress={() => setInterest(i.key)}
              />
            ))}
          </View>
        </ScrollView>
      ) : (
        <Notice
          tone="info"
          message="Pick a few interests so Friend Finder can match you with classmates."
        />
      )}
      {error ? <Notice tone="error" message={error} /> : null}
      {matches.status === 'idle' || matches.status === 'loading' ? (
        <LoadingState />
      ) : matches.status === 'error' ? (
        <Notice tone="error" message={matches.message} />
      ) : matches.data.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No matches yet"
          message="As more classmates turn on Friend Finder, people who share your interests show up here."
        />
      ) : (
        matches.data.map((m) => {
          const s = status[m.user_id] ?? m.connection_status;
          return (
            <Card key={m.user_id}>
              <View style={{ gap: spacing.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                  <Avatar path={m.avatar_path} name={m.display_name} size={48} />
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyStrong">{m.display_name}</Text>
                    <Text variant="caption" color="textMuted">
                      {m.class_year ? `Class of ${m.class_year}` : 'Classmate'}
                      {m.same_class_year ? ' · Same class' : ''}
                    </Text>
                  </View>
                </View>
                {m.intro ? <Text>{m.intro}</Text> : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                  {m.shared_interests.length ? (
                    <Badge
                      label={`Both like ${sharedSummary(m.shared_interests)}`}
                      tone="neutral"
                    />
                  ) : null}
                  {m.shared_events.length ? (
                    <Badge
                      label={`Both going to ${sharedSummary(m.shared_events, 1)}`}
                      tone="brand"
                    />
                  ) : null}
                </View>
                {s === 'connected' ? (
                  <Badge label="Connected" tone="green" />
                ) : s === 'requested' ? (
                  <Badge label="Request sent" tone="neutral" />
                ) : s === 'incoming' ? (
                  <Button
                    label="Respond to request"
                    size="md"
                    onPress={() => router.push('/friend-finder')}
                  />
                ) : (
                  <Button
                    label="Connect"
                    variant="outline"
                    size="md"
                    onPress={() => void connect(m)}
                  />
                )}
              </View>
            </Card>
          );
        })
      )}
    </View>
  );
}
