import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';
import { FeedList } from '@/components/feed-list';
import { FriendFinderDiscover } from '@/components/friend-finder/discover';
import { NearbyUniversitiesList } from '@/components/next-door/nearby-list';
import { Button, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { canUseFriendFinder, useMyRoles } from '@/features/rbac';
import { FEED_SCOPES, type FeedScope, newCountLabel, usePostViewer } from '@/features/social';
import { useTheme } from '@/theme';

type Section = 'feed' | 'next_door' | 'friend_finder';

const TITLES: Record<Section, string> = {
  feed: 'Social',
  next_door: 'Next Door',
  friend_finder: 'Friend Finder',
};

/**
 * Spec §24-§26: the campus feed, Next Door (events at neighboring universities) and Friend
 * Finder. Nothing is built around following. All three follow the app's light/dark setting.
 */
export default function SocialScreen() {
  const params = useLocalSearchParams<{ section?: string }>();
  const [override, setOverride] = useState<{ param?: string; section: Section } | null>(null);
  const paramSection: Section | null =
    params.section === 'feed' ||
    params.section === 'next_door' ||
    params.section === 'friend_finder'
      ? params.section
      : null;
  const section: Section =
    override && override.param === params.section ? override.section : (paramSection ?? 'feed');
  return (
    <SocialBody
      section={section}
      onSection={(next) => setOverride({ param: params.section, section: next })}
    />
  );
}

function HeaderIcon({
  icon,
  label,
  onPress,
}: {
  icon: 'search' | 'people-outline' | 'options-outline';
  label: string;
  onPress: () => void;
}) {
  const { colors, minTouchTarget } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={{
        width: minTouchTarget,
        height: minTouchTarget,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={icon} size={24} color={colors.text} />
    </Pressable>
  );
}

/** Labeled header shortcut (icon + word) so the destination is readable at a glance. */
function HeaderLink({
  icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: 'people-outline' | 'options-outline';
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { colors, minTouchTarget, radius, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        minHeight: minTouchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        paddingHorizontal: spacing.sm + 2,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.brand} />
      <Text variant="label">{label}</Text>
    </Pressable>
  );
}

function SocialBody({ section, onSection }: { section: Section; onSection: (s: Section) => void }) {
  const { colors, spacing, radius } = useTheme();
  const { viewer, campus, permissions, permissionsLoading, permissionsError, reloadPermissions } =
    usePostViewer();
  const [scope, setScope] = useState<FeedScope>('for_you');
  const [refreshKey, setRefreshKey] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const onRemaining = useCallback((n: number) => setRemaining(n), []);

  const roles = useMyRoles();
  const canPost = permissions.has('posts.create');
  const hasNextDoor = permissions.has('community.next_door');
  const hasFriendFinder = canUseFriendFinder(
    campus.profile?.account_type,
    permissions.has('community.friend_finder'),
    roles.isOwner,
  );
  const canModerate = permissions.has('posts.moderate');
  const sections: { value: Section; label: string }[] = [
    { value: 'feed', label: 'Feed' },
    ...(hasNextDoor ? [{ value: 'next_door' as const, label: 'Next Door' }] : []),
    ...(hasFriendFinder ? [{ value: 'friend_finder' as const, label: 'Friend Finder' }] : []),
  ];
  const active = sections.some((s) => s.value === section) ? section : 'feed';
  const chipRow = { flexDirection: 'row' as const, gap: spacing.sm, paddingRight: spacing.lg };
  const pill = active === 'friend_finder' ? newCountLabel(remaining) : null;
  const profile = campus.profile;

  return (
    <Screen
      inTabBar
      scroll={active !== 'friend_finder'}
      refreshing={false}
      onRefresh={() => setRefreshKey((k) => k + 1)}
      header={
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text variant="title">{TITLES[active]}</Text>
            {pill ? (
              <View
                style={{
                  paddingHorizontal: spacing.sm + 2,
                  paddingVertical: 3,
                  borderRadius: radius.pill,
                  backgroundColor: colors.primary,
                }}
              >
                <Text variant="label" style={{ color: colors.onPrimary }}>
                  {pill}
                </Text>
              </View>
            ) : null}
            <View style={{ flex: 1 }} />
            {active === 'next_door' ? (
              <HeaderIcon
                icon="search"
                label={searchOpen ? 'Close search' : 'Search nearby universities'}
                onPress={() => setSearchOpen((o) => !o)}
              />
            ) : null}
            {active === 'friend_finder' ? (
              <>
                <HeaderLink
                  icon="people-outline"
                  label="Matches"
                  accessibilityLabel="Your matches"
                  onPress={() => router.push('/friend-finder')}
                />
                <HeaderLink
                  icon="options-outline"
                  label="Settings"
                  accessibilityLabel="Friend Finder settings"
                  onPress={() => router.push('/friend-finder/settings')}
                />
              </>
            ) : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
            <View style={chipRow}>
              {sections.map((s) => (
                <Chip
                  key={s.value}
                  role="radio"
                  label={s.label}
                  selected={active === s.value}
                  onPress={() => onSection(s.value)}
                />
              ))}
            </View>
          </ScrollView>
        </View>
      }
    >
      {campus.loading || permissionsLoading ? (
        <LoadingState />
      ) : permissionsError ? (
        <ErrorState
          message={permissionsError}
          retry={{ label: 'Try again', onPress: reloadPermissions }}
        />
      ) : !viewer ? (
        <EmptyState
          icon="lock-closed-outline"
          accent="blue"
          title="Social opens after verification"
          message="Once your university account is verified, you’ll see campus posts here."
        />
      ) : active === 'feed' ? (
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flex: 1, flexGrow: 1 }}
            >
              <View style={chipRow}>
                {FEED_SCOPES.map((s) => (
                  <Chip
                    key={s.value}
                    role="radio"
                    label={s.label}
                    selected={scope === s.value}
                    onPress={() => setScope(s.value)}
                  />
                ))}
              </View>
            </ScrollView>
            {canPost ? (
              <Button
                label="Post an update"
                size="md"
                fullWidth={false}
                onPress={() => router.push('/posts/new')}
              />
            ) : null}
          </View>
          <FeedList
            scope={scope}
            viewer={viewer}
            timeZone={campus.timeZone}
            canModerate={canModerate}
            refreshKey={refreshKey}
            empty={{
              title: 'Nothing here yet',
              message:
                'Posts from your school, organizations, Faculty, Staff and Active Members show up here.',
            }}
          />
        </View>
      ) : active === 'next_door' ? (
        <NearbyUniversitiesList
          refreshKey={refreshKey}
          searchOpen={searchOpen}
          canManage={permissions.has('university.manage_settings')}
        />
      ) : (
        <FriendFinderDiscover
          me={{
            userId: viewer.userId,
            universityId: viewer.universityId,
            name: profile?.display_name ?? '',
            avatarPath: profile?.avatar_path ?? null,
          }}
          refreshKey={refreshKey}
          onRemaining={onRemaining}
        />
      )}
    </Screen>
  );
}
