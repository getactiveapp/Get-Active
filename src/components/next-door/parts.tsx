import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { type ComponentProps, type ReactNode, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import { eventImageUrl, formatEventDay, formatEventTime } from '@/features/events';
import {
  countLabel,
  type NearbyUniversity,
  type NextDoorEvent,
  nearbySummary,
  universityInitial,
} from '@/features/next-door';
import { logger } from '@/lib/logger';
import { palette, useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Dark card surface used across Next Door and Friend Finder (#1C1C1E-ish). */
export const DARK_CARD = palette.neutral[800];

/** Red circle with the school's initial in white. */
export function UniversityAvatar({ name, size = 48 }: { name: string; size?: number }) {
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: palette.red[500],
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: palette.neutral[0], fontSize: size * 0.42, fontWeight: '800' }}>
        {universityInitial(name)}
      </Text>
    </View>
  );
}

/** Pin + "0.6 miles away · 12 events". */
export function DistanceLine({ miles, events }: { miles: number | null; events: number }) {
  const { spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
      <Ionicons name="location-outline" size={14} color={palette.neutral[400]} />
      <Text variant="caption" style={{ color: palette.neutral[400] }}>
        {nearbySummary(miles, events)}
      </Text>
    </View>
  );
}

export function NearbyUniversityCard({ school }: { school: NearbyUniversity }) {
  const { spacing, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${school.name}, ${nearbySummary(school.distance_miles, school.event_count)}`}
      onPress={() => router.push(`/next-door/${school.id}`)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.lg,
        borderRadius: radius.lg,
        backgroundColor: pressed ? palette.neutral[700] : DARK_CARD,
      })}
    >
      <UniversityAvatar name={school.name} />
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <Text variant="bodyStrong" numberOfLines={2} style={{ color: palette.neutral[0] }}>
          {school.name}
        </Text>
        <DistanceLine miles={school.distance_miles} events={school.event_count} />
      </View>
      <Ionicons name="chevron-forward" size={18} color={palette.neutral[500]} />
    </Pressable>
  );
}

/** Brand gradient used when an event has no photo (external listings never do). */
export function BrandGradient({
  height,
  icon = 'calendar-outline',
}: {
  height: number;
  icon?: IconName;
}) {
  return (
    <LinearGradient
      colors={[palette.red[500], palette.red[900], palette.neutral[950]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ height, width: '100%', alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={Math.min(height / 3, 48)} color="rgba(255,255,255,0.85)" />
    </LinearGradient>
  );
}

/** Event photo from the private bucket (RLS lets nearby campuses read shared events), or the gradient. */
export function NextDoorHero({
  path,
  height,
  title,
}: {
  path: string | null;
  height: number;
  title: string;
}) {
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    eventImageUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((e: unknown) => logger.warn('Next Door image unavailable', e));
    return () => {
      cancelled = true;
    };
  }, [path]);
  const uri = path && loaded?.path === path ? loaded.url : null;
  return (
    <View accessibilityRole="image" accessibilityLabel={`${title} image`} style={{ height }}>
      {uri ? (
        <Image
          source={{ uri }}
          style={{ width: '100%', height }}
          contentFit="cover"
          transition={150}
        />
      ) : (
        <BrandGradient height={height} />
      )}
    </View>
  );
}

/** Round heart over an event image. */
export function HeartButton({
  liked,
  onPress,
  title,
  disabled,
}: {
  liked: boolean;
  onPress: () => void;
  title: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={liked ? `Unlike ${title}` : `Like ${title}`}
      accessibilityState={{ selected: liked, disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons
        name={liked ? 'heart' : 'heart-outline'}
        size={22}
        color={liked ? palette.red[500] : palette.neutral[0]}
      />
    </Pressable>
  );
}

/** "12 attending" for shared Get Active events, "3 interested" (likes) for external listings. */
export function attendanceText(ev: Pick<NextDoorEvent, 'going_count' | 'like_count'>): string {
  return ev.going_count !== null
    ? countLabel(ev.going_count, 'attending', 'attending')
    : countLabel(ev.like_count, 'interested', 'interested');
}

export function whenText(ev: Pick<NextDoorEvent, 'starts_at' | 'time_zone'>): string {
  const at = new Date(ev.starts_at);
  return `${formatEventDay(at, ev.time_zone)} · ${formatEventTime(at, ev.time_zone)}`;
}

export function IconLine({ icon, children }: { icon: IconName; children: ReactNode }) {
  const { spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
      <Ionicons name={icon} size={14} color={palette.neutral[400]} />
      <Text
        variant="caption"
        numberOfLines={1}
        style={{ color: palette.neutral[300], flexShrink: 1 }}
      >
        {children}
      </Text>
    </View>
  );
}

export function NextDoorEventCard({
  event,
  onToggleLike,
  canLike,
}: {
  event: NextDoorEvent;
  onToggleLike: (ev: NextDoorEvent) => void;
  canLike: boolean;
}) {
  const { spacing, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${event.title}, ${whenText(event)}`}
      onPress={() =>
        router.push({
          pathname: '/next-door/events/[id]',
          params: { id: event.id, kind: event.kind },
        })
      }
      style={({ pressed }) => ({
        borderRadius: radius.lg,
        overflow: 'hidden',
        backgroundColor: DARK_CARD,
        opacity: pressed ? 0.92 : 1,
      })}
    >
      <View>
        <NextDoorHero path={event.image_path} height={160} title={event.title} />
        {canLike ? (
          <View style={{ position: 'absolute', top: spacing.md, right: spacing.md }}>
            <HeartButton
              liked={event.liked}
              title={event.title}
              onPress={() => onToggleLike(event)}
            />
          </View>
        ) : null}
      </View>
      <View style={{ padding: spacing.lg, gap: spacing.xs }}>
        <Text variant="subheading" numberOfLines={2} style={{ color: palette.neutral[0] }}>
          {event.title}
        </Text>
        {event.description ? (
          <Text variant="caption" numberOfLines={2} style={{ color: palette.neutral[400] }}>
            {event.description}
          </Text>
        ) : null}
        <View style={{ gap: spacing.xxs, marginTop: spacing.xs }}>
          <IconLine icon="calendar-outline">{whenText(event)}</IconLine>
          <IconLine icon="location-outline">{event.location_name}</IconLine>
          <IconLine icon="people-outline">{attendanceText(event)}</IconLine>
        </View>
      </View>
    </Pressable>
  );
}

/** Back arrow + title on the dark Next Door screens (the stack header is hidden there). */
export function DarkHeader({ title, right }: { title: string; right?: ReactNode }) {
  const { spacing, minTouchTarget } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/social'))}
        hitSlop={8}
        style={{ width: minTouchTarget, height: minTouchTarget, justifyContent: 'center' }}
      >
        <Ionicons name="arrow-back" size={24} color={palette.neutral[0]} />
      </Pressable>
      <Text variant="heading" numberOfLines={1} style={{ flex: 1, color: palette.neutral[0] }}>
        {title}
      </Text>
      {right}
    </View>
  );
}
