import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import type { ComponentProps, ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DARK_CARD, DarkHeader, NextDoorHero } from '@/components/next-door/parts';
import { useNextDoorLikes } from '@/components/next-door/use-like';
import { EmptyState, ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
import {
  formatEventDay,
  formatEventTime,
  mapsUrl,
  useCampus,
  zoneAbbreviation,
} from '@/features/events';
import { countLabel, getNextDoorEvent, type NextDoorEventKind } from '@/features/next-door';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { palette, ThemeProvider, useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

export default function NextDoorEventScreen() {
  return (
    <ThemeProvider scheme="dark">
      <Body />
    </ThemeProvider>
  );
}

function openUrl(url: string, what: string) {
  void Linking.openURL(url).catch((e: unknown) => {
    logger.warn(`Opening ${what} failed`, e);
    Alert.alert('Couldn’t open', `We couldn’t open ${what} on this device.`);
  });
}

function Body() {
  const { spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; kind: string }>();
  const kind: NextDoorEventKind = params.kind === 'external' ? 'external' : 'shared';
  const campus = useCampus();
  const { permissions } = usePermissions();
  const likes = useNextDoorLikes(campus.profile?.id ?? null);
  const data = useQuery(
    params.id ? `next-door-event:${kind}:${params.id}` : null,
    () => getNextDoorEvent(kind, params.id ?? ''),
    'We couldn’t load this event.',
    { keepPrevious: true },
  );

  if (data.status === 'idle' || data.status === 'loading')
    return (
      <Screen header={<DarkHeader title="" />}>
        <LoadingState />
      </Screen>
    );
  if (data.status === 'error' || !data.data)
    return (
      <Screen header={<DarkHeader title="Event" />}>
        {data.status === 'error' ? (
          <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
        ) : (
          <EmptyState
            icon="calendar-outline"
            title="Event unavailable"
            message="It may have ended, been cancelled, or stopped being shared with nearby campuses."
          />
        )}
      </Screen>
    );

  const ev = likes.apply(data.data);
  const start = new Date(ev.starts_at);
  const end = new Date(ev.ends_at);
  const sameDay = formatEventDay(start, ev.time_zone) === formatEventDay(end, ev.time_zone);
  const zone = zoneAbbreviation(ev.time_zone, start);
  const timeRange = sameDay
    ? `${formatEventTime(start, ev.time_zone)} – ${formatEventTime(end, ev.time_zone)} ${zone}`
    : `${formatEventTime(start, ev.time_zone)} ${zone} – ${formatEventDay(end, ev.time_zone)}, ${formatEventTime(end, ev.time_zone)}`;
  const people =
    ev.going_count !== null
      ? `${countLabel(ev.going_count, 'person', 'people')} going`
      : `${countLabel(ev.like_count, 'person', 'people')} interested`;
  const canLike = permissions.has('posts.interact');

  return (
    <Screen
      edges={['left', 'right']}
      padded={false}
      refreshing={false}
      onRefresh={data.reload}
      contentStyle={{ paddingTop: 0, paddingBottom: 96 + insets.bottom }}
      overlay={
        <View
          accessibilityRole="text"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: palette.red[500],
            paddingHorizontal: spacing.lg,
            paddingTop: spacing.md,
            paddingBottom: spacing.md + insets.bottom,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
          }}
        >
          <Ionicons name="information-circle" size={20} color={palette.neutral[0]} />
          <Text variant="bodyStrong" style={{ color: palette.neutral[0], flex: 1 }}>
            This is an external event from {ev.university_name}
          </Text>
        </View>
      }
    >
      <View>
        <NextDoorHero path={ev.image_path} height={280} title={ev.title} />
        <View
          style={{
            position: 'absolute',
            top: insets.top + spacing.sm,
            left: spacing.md,
            borderRadius: 24,
            backgroundColor: 'rgba(0,0,0,0.5)',
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/social'))}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="arrow-back" size={24} color={palette.neutral[0]} />
          </Pressable>
        </View>
      </View>
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.lg }}>
        <View style={{ gap: spacing.xs }}>
          <Text variant="title" style={{ color: palette.neutral[0] }}>
            {ev.title}
          </Text>
          {ev.host_name ? (
            <Text style={{ color: palette.neutral[400] }}>by {ev.host_name}</Text>
          ) : null}
        </View>
        {canLike ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ev.liked ? 'Unlike this event' : 'Like this event'}
            accessibilityState={{ selected: ev.liked }}
            onPress={() => void likes.toggle(ev)}
            style={({ pressed }) => ({
              alignSelf: 'flex-start',
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.sm,
              minHeight: 44,
              borderRadius: radius.pill,
              borderWidth: 1.5,
              borderColor: ev.liked ? palette.red[500] : palette.neutral[600],
              backgroundColor: pressed ? palette.neutral[700] : DARK_CARD,
            })}
          >
            <Ionicons
              name={ev.liked ? 'heart' : 'heart-outline'}
              size={20}
              color={ev.liked ? palette.red[500] : palette.neutral[0]}
            />
            <Text variant="bodyStrong" style={{ color: palette.neutral[0] }}>
              {ev.liked ? 'Liked' : 'Like'}
              {ev.like_count ? ` · ${ev.like_count}` : ''}
            </Text>
          </Pressable>
        ) : null}
        {likes.error ? <Notice tone="error" message={likes.error} /> : null}
        <View style={{ gap: spacing.md }}>
          <InfoRow icon="calendar" title={formatEventDay(start, ev.time_zone)} detail={timeRange} />
          <InfoRow
            icon="location"
            title={ev.location_name}
            detail={ev.location_address ?? undefined}
            extra={
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`View ${ev.location_name} on map`}
                onPress={() => openUrl(mapsUrl(ev, Platform.OS), 'maps')}
                hitSlop={8}
              >
                <Text variant="label" style={{ color: palette.red[500] }}>
                  View on map
                </Text>
              </Pressable>
            }
          />
          <InfoRow icon="people" title={people} />
        </View>
        {ev.description ? (
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading" style={{ color: palette.neutral[0] }}>
              About
            </Text>
            <Text style={{ color: palette.neutral[300] }}>{ev.description}</Text>
          </View>
        ) : null}
        {ev.tags.length ? (
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading" style={{ color: palette.neutral[0] }}>
              Tags
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {ev.tags.map((t) => (
                <View
                  key={t}
                  style={{
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs + 2,
                    borderRadius: radius.pill,
                    backgroundColor: DARK_CARD,
                  }}
                >
                  <Text variant="label" style={{ color: palette.neutral[200] }}>
                    {t}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}
        {ev.source_url ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => openUrl(ev.source_url ?? '', 'the event page')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}
          >
            <Ionicons name="open-outline" size={16} color={palette.red[500]} />
            <Text variant="label" style={{ color: palette.red[500] }}>
              Event page at {ev.university_name}
            </Text>
          </Pressable>
        ) : (
          <Text variant="caption" style={{ color: palette.neutral[500] }}>
            Shared by {ev.university_name} on Get Active. RSVPs happen at the host school.
          </Text>
        )}
      </View>
    </Screen>
  );
}

function InfoRow({
  icon,
  title,
  detail,
  extra,
}: {
  icon: IconName;
  title: string;
  detail?: string;
  extra?: ReactNode;
}) {
  const { spacing, radius } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: radius.md,
          backgroundColor: DARK_CARD,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={20} color={palette.red[500]} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" style={{ color: palette.neutral[0] }}>
          {title}
        </Text>
        {detail ? (
          <Text variant="caption" style={{ color: palette.neutral[400] }}>
            {detail}
          </Text>
        ) : null}
        {extra}
      </View>
    </View>
  );
}
