import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { EventCard } from '@/components/event-card';
import { IconButton } from '@/components/icon-button';
import { NotificationRow } from '@/components/notification-row';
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
import { greeting, useHomeData } from '@/features/home';
import { markRead, notificationHref, useNotifications } from '@/features/notifications';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

interface Tool {
  label: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  href: Href;
}

function HypeManCard() {
  const { colors, spacing } = useTheme();
  return (
    <Card
      onPress={() => router.push('/hype-man')}
      accessibilityLabel="Open HYPE MAN, your campus assistant"
      accentColor={colors.primary}
    >
      <View style={[styles.row, { gap: spacing.md }]}>
        <Ionicons name="chatbubble-ellipses" size={28} color={colors.primary} />
        <View style={styles.flex}>
          <Text variant="subheading">HYPE MAN</Text>
          <Text color="textMuted">Your campus assistant</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
      </View>
    </Card>
  );
}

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

function EventSection({
  title,
  events,
  timeZone,
  empty,
}: {
  title: string;
  events: Event[];
  timeZone: string;
  empty?: ReactNode;
}) {
  const { spacing } = useTheme();
  if (events.length === 0 && !empty) return null;
  return (
    <View style={{ gap: spacing.sm }}>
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
      {events.length
        ? events.map((e) => <EventCard key={e.id} event={e} timeZone={timeZone} />)
        : empty}
    </View>
  );
}

export default function HomeScreen() {
  const { colors, spacing } = useTheme();
  const { status, devPreview } = useSession();
  const profile = useMyProfile();
  const permissions = usePermissions();
  const { unread, refresh: refreshUnread } = useNotifications();

  const ready = profile.status === 'ready' ? profile.profile : null;
  // Reload Home when notifications change so the preview stays current.
  const home = useHomeData(ready?.id ?? null, ready?.university_id ?? null, String(unread ?? ''));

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
      <Screen>
        {header}
        <HypeManCard />
        <EmptyState
          icon="calendar-outline"
          title="Sign in to see events"
          message="Upcoming, recommended and popular events come from your university."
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

  const { university, interests, recentNotifications, upcomingEvents, popularEvents } = home.data;
  const recommended = home.data.recommendedEvents;
  const tz = university?.timezone ?? 'America/New_York';
  const perms = permissions.permissions;
  const tools: Tool[] = [];
  if (perms.has('users.manage')) {
    tools.push({
      label: 'Verify accounts',
      icon: 'shield-checkmark-outline',
      href: '/review-accounts',
    });
  }
  if (perms.has('applications.review_active_member')) {
    tools.push({
      label: 'Review Active Member applications',
      icon: 'ribbon-outline',
      href: '/review-applications',
    });
  }
  if (perms.has('events.create')) {
    tools.push({ label: 'Create an event', icon: 'add-circle-outline', href: '/events/new' });
  }
  if (ready.account_type === 'student') {
    tools.push({
      label: 'Become an Active Member',
      icon: 'rocket-outline',
      href: '/active-member',
    });
  }

  return (
    <Screen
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

      <HypeManCard />

      <Card accessibilityLabel="Your interests">
        <View style={{ gap: spacing.sm }}>
          <View style={[styles.row, { gap: spacing.sm }]}>
            <Text variant="subheading" style={styles.flex}>
              Your interests
            </Text>
            <Button
              label={interests.length ? 'Edit' : 'Choose'}
              variant="ghost"
              size="md"
              fullWidth={false}
              onPress={() => router.push('/interests')}
            />
          </View>
          {interests.length ? (
            <View style={styles.wrap}>
              {interests.map((i) => (
                <Badge key={i.key} label={i.label} tone="neutral" />
              ))}
            </View>
          ) : (
            <Text color="textMuted">
              Pick what you’re into so Get Active can recommend events and people that fit you.
            </Text>
          )}
        </View>
      </Card>

      {tools.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Your tools</Text>
          {tools.map((t) => (
            <Card key={t.label} onPress={() => router.push(t.href)} accessibilityLabel={t.label}>
              <View style={[styles.row, { gap: spacing.md }]}>
                <Ionicons name={t.icon} size={22} color={colors.accent.orange} />
                <Text variant="bodyStrong" style={styles.flex}>
                  {t.label}
                </Text>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </View>
            </Card>
          ))}
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <View style={[styles.row, { gap: spacing.sm }]}>
          <Text variant="subheading" style={styles.flex}>
            Notifications
          </Text>
          <Button
            label="See all"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={() => router.push('/notifications')}
          />
        </View>
        {recentNotifications.length ? (
          recentNotifications.map((n) => (
            <NotificationRow
              key={n.id}
              notification={n}
              onPress={() => {
                if (!n.read_at) {
                  markRead(n.id)
                    .then(refreshUnread)
                    .catch((e: unknown) => logger.warn('Mark read failed', e));
                }
                const href = notificationHref(n.data);
                router.push(href ?? '/notifications');
              }}
            />
          ))
        ) : (
          <Text color="textMuted">You’re all caught up.</Text>
        )}
      </View>

      {upcomingEvents.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          iconColor={colors.accent.blue}
          title="No upcoming events"
          message="Nothing is scheduled at your university yet. New events show up here."
        />
      ) : (
        <>
          <EventSection
            title="Recommended for you"
            events={recommended}
            timeZone={tz}
            empty={
              <Text color="textMuted">
                {interests.length
                  ? 'No upcoming events match your interests yet.'
                  : 'Choose your interests to get event recommendations.'}
              </Text>
            }
          />
          <EventSection title="Upcoming" events={upcomingEvents} timeZone={tz} />
          <EventSection title="Popular" events={popularEvents} timeZone={tz} />
        </>
      )}

      <CampusActivity />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  flex: { flex: 1 },
});
