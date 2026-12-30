import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import Ionicons from '@expo/vector-icons/Ionicons';
import { EventCard } from '@/components/event-card';
import { EventImage } from '@/components/event-image';
import { FeaturedCarousel } from '@/components/featured-carousel';
import { HypeManLogo } from '@/components/hype-man-logo';
import { IconButton } from '@/components/icon-button';
import { PostCard } from '@/components/post-card';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Logo,
  Notice,
  ResponsiveGrid,
  Screen,
  Text,
} from '@/components/ui';
import { useSession } from '@/features/auth';
import { formatEventWhen } from '@/features/events';
import { greeting, useHomeData } from '@/features/home';
import { useNotifications } from '@/features/notifications';
import { useMyProfile } from '@/features/profile';
import { canDeletePost } from '@/features/posts';
import { usePermissions } from '@/features/rbac';
import { loadFeed, usePostViewer } from '@/features/social';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';
import type { Event } from '@/types/database';

/**
 * Red "+" in the Home header: a shortcut straight to Host an event. Shown only to people whose
 * backend permissions include events.create, the same check the Events tab uses.
 */
function HostEventButton() {
  const { colors, minTouchTarget, palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Host an event"
      accessibilityHint="Opens the form to schedule a campus event"
      onPress={() => router.push('/events/new')}
      hitSlop={6}
      style={({ pressed }) => ({
        width: minTouchTarget,
        height: minTouchTarget,
        borderRadius: minTouchTarget / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.primaryPressed : colors.primary,
      })}
    >
      <Ionicons name="add" size={26} color={palette.neutral[0]} />
    </Pressable>
  );
}

/**
 * Unified Search + HYPE MAN bar on Home. Tapping the bar opens Search; the round HYPE MAN logo
 * button on the right opens HYPE MAN directly. Replaces the old header search icon and the
 * floating HYPE MAN bubble.
 */
function CampusSearchBar() {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: minTouchTarget + 8,
        paddingLeft: spacing.md,
        paddingRight: spacing.xs,
        paddingVertical: spacing.xs,
        gap: spacing.sm,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <Pressable
        accessibilityRole="search"
        accessibilityLabel="Search campus or ask HYPE MAN"
        onPress={() => router.push('/search')}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          minHeight: minTouchTarget,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Ionicons name="search" size={20} color={colors.textMuted} />
        <Text color="textMuted" numberOfLines={1} style={{ flex: 1 }}>
          Search campus or ask HYPE MAN...
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open HYPE MAN, your campus assistant"
        onPress={() => router.push('/hype-man')}
        hitSlop={4}
        style={({ pressed }) => ({
          width: minTouchTarget,
          height: minTouchTarget,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <HypeManLogo size={36} />
      </Pressable>
    </View>
  );
}

const HOME_POSTS = 3;

/** Spec §18: campus and organization activity, the top of the campus feed (not a following feed). */
function CampusActivity({ preview = false }: { preview?: boolean }) {
  const { colors, spacing } = useTheme();
  const { columns } = useResponsive();
  const { viewer, campus, permissions } = usePostViewer();
  const feed = useQuery(
    viewer && !preview ? `home-feed:${viewer.userId}` : null,
    () => loadFeed('for_you'),
    'We couldn’t load campus activity.',
    { keepPrevious: true },
  );
  const [hidden, setHidden] = useState<string[]>([]);
  const posts =
    feed.status === 'ready'
      ? feed.data.filter((p) => !hidden.includes(p.id)).slice(0, HOME_POSTS)
      : [];
  return (
    <View style={{ gap: spacing.sm }}>
      <Badge label="Campus activity" tone="green" />
      {feed.status === 'loading' ? (
        <LoadingState />
      ) : feed.status === 'error' ? (
        <Notice tone="error" message={feed.message} />
      ) : posts.length && viewer ? (
        <>
          <ResponsiveGrid columns={columns('posts')} gap={spacing.md}>
            {posts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                reason={p.reason}
                timeZone={campus.timeZone}
                viewer={viewer}
                canEdit={p.author_id === viewer.userId}
                canDelete={canDeletePost(p, {
                  userId: viewer.userId,
                  managedOrgIds: [],
                  canModerate: permissions.has('posts.moderate'),
                })}
                onDeleted={() => setHidden((h) => [...h, p.id])}
              />
            ))}
          </ResponsiveGrid>
          <Button
            label="See more in Social"
            variant="outline"
            onPress={() => router.push('/social')}
          />
        </>
      ) : (
        <EmptyState
          icon="megaphone-outline"
          iconColor={colors.accent.green}
          title="Nothing posted yet"
          message="Posts and announcements from your school and campus organizations show up here."
        />
      )}
    </View>
  );
}

function SectionHeader({ title }: { title: string }) {
  const { spacing } = useTheme();
  return (
    <View style={[styles.row, { gap: spacing.sm }]}>
      <Text variant="subheading" style={styles.flex}>
        {title}
      </Text>
      <Button
        label="All events"
        variant="ghost"
        size="md"
        fullWidth={false}
        onPress={() => router.push('/events')}
      />
    </View>
  );
}

/** Compact horizontal cards for "Recommended for you". */
function MiniCard({ event, timeZone }: { event: Event; timeZone: string }) {
  const { spacing } = useTheme();
  const { isCompact, isWide } = useResponsive();
  const cardWidth = isCompact ? 156 : isWide ? 220 : 180;
  const when = formatEventWhen(event.starts_at, event.ends_at, timeZone);
  return (
    <Card
      onPress={() => router.push(`/events/${event.id}`)}
      accessibilityLabel={`${event.title}, ${when}`}
    >
      <View style={{ width: cardWidth, gap: spacing.xs }}>
        <EventImage
          path={event.image_path}
          category={event.category}
          title={event.title}
          height={100}
        />
        <Text variant="bodyStrong" numberOfLines={2}>
          {event.title}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1}>
          {when}
        </Text>
      </View>
    </Card>
  );
}

export default function HomeScreen() {
  const { colors, spacing } = useTheme();
  const { columns, horizontalPadding, isCompact } = useResponsive();
  const { status, devPreview } = useSession();
  const profile = useMyProfile();
  const permissions = usePermissions();
  const { unread, refresh: refreshUnread } = useNotifications();

  const ready = profile.status === 'ready' ? profile.profile : null;
  const home = useHomeData(ready?.id ?? null, ready?.university_id ?? null, '');

  const header = (
    <View style={[styles.row, { gap: spacing.sm }]}>
      <Logo size={isCompact ? 34 : 40} />
      <Text
        variant="title"
        style={styles.flex}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        Get Active
      </Text>
      {ready ? (
        <>
          {permissions.status === 'ready' && permissions.permissions.has('events.create') ? (
            <HostEventButton />
          ) : null}
          <IconButton
            icon="notifications-outline"
            label="Notifications"
            badge={unread}
            onPress={() => router.push('/notifications')}
          />
        </>
      ) : null}
    </View>
  );

  // Development preview without an account: no personal data exists.
  if (devPreview && status !== 'signed_in') {
    return (
      <Screen inTabBar maxWidth="wide">
        {header}
        <CampusSearchBar />
        <EmptyState
          icon="calendar-outline"
          title="Sign in to see events"
          message="Featured, upcoming and recommended events come from your university."
        />
        <CampusActivity preview />
      </Screen>
    );
  }

  if (!ready || home.status === 'idle' || home.status === 'loading') {
    return <LoadingState message="Loading your campus…" />;
  }
  if (home.status === 'error') {
    return (
      <ErrorState message={home.message} retry={{ label: 'Try again', onPress: home.reload }} />
    );
  }

  const { university, carousel, upcomingEvents, recommendedEvents } = home.data;
  const tz = university?.timezone ?? 'America/New_York';
  // Featured events already lead; recommendations get their own row then.
  const extraPicks =
    carousel.source === 'featured'
      ? recommendedEvents.filter((e) => !carousel.events.some((c) => c.id === e.id))
      : [];

  return (
    <Screen
      inTabBar
      maxWidth="wide"
      refreshing={false}
      onRefresh={() => {
        home.reload();
        refreshUnread();
        permissions.reload();
      }}
    >
      {header}
      <View style={{ gap: spacing.xs }}>
        <Text variant="heading">{greeting(ready.display_name, tz)}</Text>
        {university ? (
          <Text color="textMuted">
            {[university.name, [university.city, university.state].filter(Boolean).join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        ) : null}
      </View>
      <CampusSearchBar />

      {upcomingEvents.length === 0 && carousel.events.length === 0 ? (
        // Keep the "All events" link visible when nothing is scheduled, so the full
        // events list stays reachable now that Events is no longer a bottom tab.
        <View style={{ gap: spacing.sm }}>
          <SectionHeader title="Upcoming events" />
          <EmptyState
            icon="calendar-outline"
            iconColor={colors.accent.blue}
            title="No upcoming events"
            message="Nothing is scheduled at your university yet. New events show up here."
          />
        </View>
      ) : (
        <>
          {carousel.events.length ? (
            <FeaturedCarousel
              events={carousel.events}
              source={carousel.source}
              featuredIds={carousel.featuredIds}
              timeZone={tz}
            />
          ) : null}

          {extraPicks.length ? (
            <View style={{ gap: spacing.sm }}>
              <Text variant="subheading">Recommended for you</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginHorizontal: -horizontalPadding }}
                contentContainerStyle={{ paddingHorizontal: horizontalPadding, gap: spacing.sm }}
              >
                {extraPicks.map((e) => (
                  <MiniCard key={e.id} event={e} timeZone={tz} />
                ))}
              </ScrollView>
            </View>
          ) : null}

          <View style={{ gap: spacing.sm }}>
            <SectionHeader title="Upcoming events" />
            <ResponsiveGrid columns={columns('cards')} gap={spacing.sm}>
              {upcomingEvents.map((e) => (
                <EventCard key={e.id} event={e} timeZone={tz} />
              ))}
            </ResponsiveGrid>
          </View>
        </>
      )}

      <CampusActivity />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
