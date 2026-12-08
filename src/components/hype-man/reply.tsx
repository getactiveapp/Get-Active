import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import { formatEventWhen } from '@/features/events';
import type { AnswerSource, HypeManAnswer, HypeManEventCard } from '@/features/hype-man';
import { useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const SOURCE_ICON: Record<AnswerSource['type'], IconName> = {
  event: 'calendar-outline',
  events_list: 'calendar-outline',
  next_door: 'map-outline',
  organization: 'people-outline',
  weather: 'partly-sunny-outline',
  plans: 'bookmark-outline',
};

/** Where a verified fact came from: Get Active data or Open-Meteo weather. */
export function SourceChip({ source }: { source: AnswerSource }) {
  const { colors, radius, spacing } = useTheme();
  const origin = source.type === 'weather' ? 'Weather' : 'Get Active';
  const label = source.type === 'weather' ? source.label : `${origin} · ${source.label}`;
  return (
    <View
      accessible
      accessibilityLabel={`Source: ${label}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        maxWidth: '100%',
        paddingHorizontal: spacing.sm,
        paddingVertical: 2,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surfaceAlt,
      }}
    >
      <Ionicons name={SOURCE_ICON[source.type]} size={12} color={colors.textSecondary} />
      <Text variant="caption" color="textSecondary" numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </Text>
    </View>
  );
}

export function HypeManEventCardView({
  event,
  onOpen,
}: {
  event: HypeManEventCard;
  onOpen: (event: HypeManEventCard) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const where = event.university_name
    ? `${event.location_name} · ${event.university_name}`
    : event.location_name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open event ${event.title}`}
      onPress={() => onOpen(event)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: spacing.md,
        alignItems: 'center',
        padding: spacing.md,
        borderRadius: radius.md,
        backgroundColor: pressed ? colors.cardPressed : colors.card,
        borderWidth: 1,
        borderColor: colors.border,
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: radius.sm,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.brandSoft,
        }}
      >
        <Ionicons
          name={event.kind === 'campus' ? 'calendar' : 'map'}
          size={20}
          color={colors.brand}
        />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {event.title}
        </Text>
        <Text variant="caption" color="textSecondary" numberOfLines={1}>
          {formatEventWhen(event.starts_at, event.ends_at, event.time_zone)}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1}>
          {where}
          {event.going_count ? ` · ${event.going_count} going` : ''}
          {event.status === 'cancelled' ? ' · Cancelled' : ''}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

/** HYPE MAN's reply: verified facts with sources, then labeled AI suggestions, then event cards. */
export function HypeManReply({
  answer,
  fallbackText,
  onOpenEvent,
}: {
  answer: HypeManAnswer | null;
  fallbackText: string;
  onOpenEvent: (event: HypeManEventCard) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const facts = answer?.facts ?? [];
  const suggestions = answer ? answer.suggestions : [fallbackText];
  return (
    <View style={{ gap: spacing.sm, alignSelf: 'stretch' }}>
      {facts.length ? (
        <View
          testID="hype-man-facts"
          style={{
            gap: spacing.sm,
            padding: spacing.md,
            borderRadius: radius.lg,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="shield-checkmark" size={14} color={colors.success} />
            <Text variant="overline" color="textSecondary">
              Verified
            </Text>
          </View>
          {facts.map((f, i) => (
            <View key={i} style={{ gap: 4 }}>
              <Text>{f.text}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                {f.sources.map((s) => (
                  <SourceChip key={s.ref} source={s} />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {suggestions.length ? (
        <View
          testID="hype-man-suggestions"
          style={{
            gap: spacing.sm,
            padding: spacing.md,
            borderRadius: radius.lg,
            backgroundColor: colors.brandSoft,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: colors.brand,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="sparkles" size={14} color={colors.brand} />
            <Text variant="overline" color="brand">
              AI suggestion
            </Text>
          </View>
          {suggestions.map((s, i) => (
            <Text key={i}>{s}</Text>
          ))}
        </View>
      ) : null}
      {answer?.events.map((e) => (
        <HypeManEventCardView key={e.ref} event={e} onOpen={onOpenEvent} />
      ))}
      {answer?.trimmed ? (
        <Text variant="caption" color="textMuted">
          Part of this answer was shortened to fit.
        </Text>
      ) : null}
    </View>
  );
}
