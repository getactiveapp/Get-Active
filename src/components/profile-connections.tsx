import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Badge, Button, Card, Notice, Text } from '@/components/ui';
import { formatEventWhen, useCampus } from '@/features/events';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { type ConnectionWithEvents, listConnectionsWithEvents } from '@/features/social';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const DEFAULT_VISIBLE_EVENTS = 3;

function connectionSubtitle(c: ConnectionWithEvents): string {
  const parts: string[] = [];
  if (c.major) parts.push(c.major);
  if (c.graduation_year) parts.push(`Class of ${c.graduation_year}`);
  if (!parts.length) parts.push(ACCOUNT_TYPE_LABELS[c.account_type]);
  return parts.join(' · ');
}

function ConnectionCard({
  connection,
  timeZone,
}: {
  connection: ConnectionWithEvents;
  timeZone: string;
}) {
  const { colors, radius, spacing } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const events = connection.upcoming_events;
  const visibleEvents = expanded ? events : events.slice(0, DEFAULT_VISIBLE_EVENTS);
  const hiddenCount = events.length - visibleEvents.length;

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${connection.display_name}’s profile`}
          onPress={() => router.push(`/members/${connection.user_id}`)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
        >
          <Avatar path={connection.avatar_path} name={connection.display_name} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">{connection.display_name}</Text>
            {connection.username ? (
              <Text variant="caption" color="textMuted">
                @{connection.username}
              </Text>
            ) : null}
            <Text variant="caption" color="textMuted">
              {connectionSubtitle(connection)}
            </Text>
          </View>
          {events.length > 0 ? (
            <Badge
              label={events.length === 1 ? '1 event' : `${events.length} events`}
              tone="brand"
            />
          ) : (
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          )}
        </Pressable>

        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingTop: spacing.sm,
            gap: spacing.xs,
          }}
        >
          {events.length === 0 ? (
            <Text variant="caption" color="textMuted">
              No upcoming events yet
            </Text>
          ) : (
            <>
              <Text variant="caption" color="textMuted">
                Going to
              </Text>
              {visibleEvents.map((ev) => (
                <Pressable
                  key={ev.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open event ${ev.title}`}
                  onPress={() => router.push(`/events/${ev.id}`)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.sm,
                    paddingVertical: spacing.xs,
                    paddingHorizontal: spacing.sm,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Ionicons name="calendar-outline" size={16} color={colors.brand} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {ev.title}
                    </Text>
                    <Text variant="caption" color="textMuted" numberOfLines={1}>
                      {formatEventWhen(ev.starts_at, ev.ends_at, timeZone)}
                      {ev.location_name ? ` · ${ev.location_name}` : ''}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </Pressable>
              ))}
              {events.length > DEFAULT_VISIBLE_EVENTS ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setExpanded((prev) => !prev)}
                  style={{ paddingVertical: spacing.xxs, alignSelf: 'flex-start' }}
                >
                  <Text variant="caption" color="brand">
                    {expanded
                      ? 'Show fewer events'
                      : `Show ${hiddenCount} more ${hiddenCount === 1 ? 'event' : 'events'}`}
                  </Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
      </View>
    </Card>
  );
}

/**
 * Profile section showing mutual Friend Finder connections and the upcoming
 * published campus events each connection is registered to attend.
 */
export function ProfileConnectionsSection() {
  const { spacing } = useTheme();
  const { timeZone } = useCampus();
  const query = useQuery(
    'profile-connections',
    listConnectionsWithEvents,
    'We couldn’t load your connections.',
    { keepPrevious: true },
  );

  const count = query.status === 'ready' ? query.data.length : null;

  return (
    <View style={{ gap: spacing.sm }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text variant="subheading">Connections</Text>
          {count !== null ? (
            <Badge label={String(count)} tone={count > 0 ? 'brand' : 'neutral'} />
          ) : null}
        </View>
        {count !== null && count > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/friend-finder')}
            hitSlop={6}
          >
            <Text variant="caption" color="brand">
              Manage
            </Text>
          </Pressable>
        ) : null}
      </View>

      {query.status === 'idle' || query.status === 'loading' ? (
        <Card>
          <Text color="textMuted">Loading your connections…</Text>
        </Card>
      ) : query.status === 'error' ? (
        <View style={{ gap: spacing.xs }}>
          <Notice tone="error" message={query.message} />
          <Button label="Try again" variant="outline" size="md" onPress={query.reload} />
        </View>
      ) : query.data.length === 0 ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="bodyStrong">No connections yet</Text>
            <Text variant="caption" color="textMuted">
              Match with classmates in Friend Finder to see your connections and the upcoming events
              they’re going to.
            </Text>
            <Button
              label="Find connections"
              variant="outline"
              size="md"
              fullWidth={false}
              onPress={() => router.push('/(tabs)/social?section=friend_finder')}
            />
          </View>
        </Card>
      ) : (
        query.data.map((connection) => (
          <ConnectionCard
            key={connection.connection_id}
            connection={connection}
            timeZone={timeZone}
          />
        ))
      )}
    </View>
  );
}
