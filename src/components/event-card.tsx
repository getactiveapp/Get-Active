import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { View } from 'react-native';

import { EventImage } from '@/components/event-image';
import { Badge, Card, Text } from '@/components/ui';
import {
  categoryAccent,
  categoryLabel,
  eventPhase,
  formatEventWhen,
  isPopular,
  popularityText,
} from '@/features/events';
import { accentSplash, useTheme } from '@/theme';
import type { Event } from '@/types/database';

export interface EventCardProps {
  event: Event;
  timeZone: string;
  going?: boolean;
}

export function EventCard({ event, timeZone, going }: EventCardProps) {
  const { colors, spacing, scheme } = useTheme();
  const phase = eventPhase(event);
  const popularity = popularityText(event);
  const when = formatEventWhen(event.starts_at, event.ends_at, timeZone);
  return (
    <Card
      accentColor={accentSplash(categoryAccent(event.category), scheme).solid}
      onPress={() => router.push(`/events/${event.id}`)}
      accessibilityLabel={`${event.title}, ${when}, ${event.location_name}`}
    >
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <EventImage
          path={event.image_path}
          category={event.category}
          title={event.title}
          width={88}
          height={88}
        />
        <View style={{ flex: 1, gap: spacing.xxs }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            <Badge label={categoryLabel(event.category)} accent={categoryAccent(event.category)} />
            {phase === 'cancelled' ? <Badge label="Cancelled" tone="brand" /> : null}
            {phase === 'draft' ? <Badge label="Draft" tone="yellow" /> : null}
            {phase === 'live' ? <Badge label="Happening now" tone="green" /> : null}
            {phase === 'ended' ? <Badge label="Ended" tone="neutral" /> : null}
            {isPopular(event) && phase === 'upcoming' ? (
              <Badge label="Popular" tone="orange" />
            ) : null}
            {going ? <Badge label="Going" tone="blue" /> : null}
          </View>
          <Text variant="bodyStrong" numberOfLines={2}>
            {event.title}
          </Text>
          <Text color="textMuted" variant="caption">
            {when}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xxs }}>
            <Ionicons name="location-outline" size={14} color={colors.textMuted} />
            <Text color="textMuted" variant="caption" numberOfLines={1} style={{ flex: 1 }}>
              {event.location_name}
              {event.host_name ? ` · ${event.host_name}` : ''}
            </Text>
          </View>
          {popularity ? (
            <Text variant="caption" color="text">
              {popularity}
            </Text>
          ) : null}
        </View>
      </View>
    </Card>
  );
}
