import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import {
  FlatList,
  Pressable,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { EventImage } from '@/components/event-image';
import { Badge, Text } from '@/components/ui';
import {
  categoryLabel,
  eventPhase,
  formatEventWhen,
  isPopular,
  popularityText,
  type FeaturedSource,
} from '@/features/events';
import { useResponsive, useTheme } from '@/theme';
import type { Event } from '@/types/database';

function Slide({
  event,
  width,
  height,
  timeZone,
  featured,
}: {
  event: Event;
  width: number;
  height: number;
  timeZone: string;
  featured: boolean;
}) {
  const { colors, palette, radius, spacing } = useTheme();
  const when = formatEventWhen(event.starts_at, event.ends_at, timeZone);
  const popularity = popularityText(event);
  const white = { color: palette.neutral[0] };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${featured ? 'Featured: ' : ''}${event.title}, ${when}, ${event.location_name}`}
      onPress={() => router.push(`/events/${event.id}`)}
      style={({ pressed }) => ({
        width,
        height,
        borderRadius: radius.lg,
        overflow: 'hidden',
        backgroundColor: palette.neutral[950],
        opacity: pressed ? 0.92 : 1,
      })}
    >
      <EventImage
        path={event.image_path}
        category={event.category}
        title={event.title}
        height={height}
      />
      <View
        style={{
          position: 'absolute',
          top: spacing.md,
          left: spacing.md,
          flexDirection: 'row',
          gap: spacing.xs,
        }}
      >
        {featured ? <Badge label="Featured" tone="brand" /> : null}
        {eventPhase(event) === 'live' ? <Badge label="Happening now" tone="green" /> : null}
        {isPopular(event) ? <Badge label="Popular" tone="orange" /> : null}
      </View>
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          padding: spacing.md,
          gap: spacing.xxs,
          backgroundColor: colors.overlay,
        }}
      >
        <Text variant="caption" style={[white, { fontWeight: '700', letterSpacing: 0.6 }]}>
          {categoryLabel(event.category).toUpperCase()}
        </Text>
        <Text variant="heading" style={white} numberOfLines={2}>
          {event.title}
        </Text>
        <Text style={white} numberOfLines={1}>
          {when}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xxs }}>
          <Ionicons name="location-outline" size={14} color={palette.neutral[0]} />
          <Text variant="caption" style={[white, { flex: 1 }]} numberOfLines={1}>
            {event.location_name}
            {event.organization_id && event.host_name ? ` · ${event.host_name}` : ''}
            {popularity ? ` · ${popularity}` : ''}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

/** Big swipeable cover-image carousel at the top of Home. */
export function FeaturedCarousel({
  events,
  source,
  timeZone,
  featuredIds,
}: {
  events: Event[];
  source: FeaturedSource;
  timeZone: string;
  /** Admin-featured events; only these get the "Featured" badge. */
  featuredIds?: string[];
}) {
  const { colors, spacing } = useTheme();
  const { contentWidth, horizontalPadding, isCompact, isWide } = useResponsive();
  const [index, setIndex] = useState(0);
  // Each slide spans the full content width on every device.
  const width = contentWidth();
  // Phones keep their heights; wider screens grow the slide a little, capped so it never gets too tall.
  const cardHeight = isWide
    ? Math.min(420, Math.max(310, Math.round(width * 0.3)))
    : isCompact
      ? 240
      : 280;
  const step = width + spacing.sm;

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const i = Math.round(e.nativeEvent.contentOffset.x / step);
    if (i !== index) setIndex(Math.min(Math.max(i, 0), events.length - 1));
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="subheading">{source === 'featured' ? 'Featured' : 'Top picks'}</Text>
      <FlatList
        horizontal
        data={events}
        keyExtractor={(e) => e.id}
        renderItem={({ item }) => (
          <Slide
            event={item}
            width={width}
            height={cardHeight}
            timeZone={timeZone}
            featured={featuredIds ? featuredIds.includes(item.id) : source === 'featured'}
          />
        )}
        ItemSeparatorComponent={() => <View style={{ width: spacing.sm }} />}
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        disableIntervalMomentum
        onScroll={onScroll}
        scrollEventThrottle={32}
        // The Home ScrollView pads the screen; let slides use its full width.
        style={{ marginHorizontal: -horizontalPadding }}
        contentContainerStyle={{ paddingHorizontal: horizontalPadding }}
        accessibilityLabel={source === 'featured' ? 'Featured events' : 'Top picks'}
      />
      {events.length > 1 ? (
        <View
          style={{ flexDirection: 'row', justifyContent: 'center', gap: spacing.xs }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {events.map((e, i) => (
            <View
              key={e.id}
              style={{
                width: i === index ? 18 : 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: i === index ? colors.primary : colors.border,
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
