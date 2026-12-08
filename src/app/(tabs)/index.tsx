import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { EventCard } from '@/components/event-card';
import { EventImage } from '@/components/event-image';
import { FeaturedCarousel } from '@/components/featured-carousel';
import { HypeManBubble } from '@/components/hype-man-bubble';
import { IconButton } from '@/components/icon-button';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Logo,
  Screen,
  Text,
} from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';
import { useSession } from '@/features/auth';
import { formatEventWhen } from '@/features/events';
import { greeting, HOME_UPCOMING, useHomeData } from '@/features/home';
import { useNotifications } from '@/features/notifications';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

function CampusActivity() {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <Badge label="Campus activity" tone="green" />
      <EmptyState
        icon="megaphone-outline"
        iconColor={colors.accent.green}
        title="Nothing posted yet"
        message={`Posts, announcements and organization activity appear here with ${phaseLabel(7)}.`}
      />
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
  const when = formatEventWhen(event.starts_at, event.ends_at, timeZone);
  return (
    <Card
      onPress={() => router.push(`/events/${event.id}`)}
      accessibilityLabel={`${event.title}, ${when}`}
    >
      <View style={{ width: 180, gap: spacing.xs }}>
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
  const { status, devPreview } = useSession();
  const profile = useMyProfile();
  const permissions = usePermissions();
  const { unread, refresh: refreshUnread } = useNotifications();

  const ready = profile.status === 'ready' ? profile.profile : null;
  const home = useHomeData(ready?.id ?? null, ready?.university_id ?? null, '');

  const header = (
    <View style={[styles.row, { gap: spacing.md }]}>
      <Logo size={40} />
      <Text variant="title" style={styles.flex}>
        Get Active
      </Text>
      {ready ? (
        <>
          <IconButton icon="search" label="Search" onPress={() => router.push('/search')} />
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
      <Screen inTabBar overlay={<HypeManBubble />}>
        {header}
        <EmptyState
          icon="calendar-outline"
          title="Sign in to see events"
          message="Featured, upcoming and recommended events come from your university."
        />
        <CampusActivity />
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
      refreshing={false}
      onRefresh={() => {
        home.reload();
        refreshUnread();
        permissions.reload();
      }}
      // Room for the floating HYPE MAN bubble below the last card.
      contentStyle={{ paddingBottom: spacing.lg + 72 }}
      overlay={<HypeManBubble />}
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

      {upcomingEvents.length === 0 && carousel.events.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          iconColor={colors.accent.blue}
          title="No upcoming events"
          message="Nothing is scheduled at your university yet. New events show up here."
        />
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
                style={{ marginHorizontal: -spacing.lg }}
                contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}
              >
                {extraPicks.map((e) => (
                  <MiniCard key={e.id} event={e} timeZone={tz} />
                ))}
              </ScrollView>
            </View>
          ) : null}

          <View style={{ gap: spacing.sm }}>
            <SectionHeader title="Upcoming events" />
            {upcomingEvents.map((e) => (
              <EventCard key={e.id} event={e} timeZone={tz} />
            ))}
            {upcomingEvents.length >= HOME_UPCOMING ? (
              <Button
                label="See all upcoming events"
                variant="outline"
                onPress={() => router.push('/events')}
              />
            ) : null}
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
