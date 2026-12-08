import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';
import { FeedList } from '@/components/feed-list';
import { FriendFinderPanel } from '@/components/friend-finder-panel';
import { Button, EmptyState, LoadingState, Screen, Text } from '@/components/ui';
import { FEED_SCOPES, type FeedScope, usePostViewer } from '@/features/social';
import { useTheme } from '@/theme';

type Section = 'feed' | 'next_door' | 'friend_finder';

/**
 * Spec §24-§26: the campus feed, Next Door and Friend Finder. The feed is built around the
 * campus (school, events, organizations, interests, recency), never around following.
 */
export default function SocialScreen() {
  const { spacing } = useTheme();
  const { viewer, campus, permissions } = usePostViewer();
  const [section, setSection] = useState<Section>('feed');
  const [scope, setScope] = useState<FeedScope>('for_you');
  const [refreshKey, setRefreshKey] = useState(0);

  const canPost = permissions.has('posts.create');
  const hasNextDoor = permissions.has('community.next_door');
  const hasFriendFinder = permissions.has('community.friend_finder');
  const canModerate = permissions.has('posts.moderate');
  const sections: { value: Section; label: string }[] = [
    { value: 'feed', label: 'Feed' },
    ...(hasNextDoor ? [{ value: 'next_door' as const, label: 'Next Door' }] : []),
    ...(hasFriendFinder ? [{ value: 'friend_finder' as const, label: 'Friend Finder' }] : []),
  ];
  const active = sections.some((s) => s.value === section) ? section : 'feed';
  const chipRow = { flexDirection: 'row' as const, gap: spacing.sm, paddingRight: spacing.lg };

  return (
    <Screen
      inTabBar
      refreshing={false}
      onRefresh={() => setRefreshKey((k) => k + 1)}
      header={
        <View style={{ gap: spacing.sm }}>
          <Text variant="title">Social</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
            <View style={chipRow}>
              {sections.map((s) => (
                <Chip
                  key={s.value}
                  role="radio"
                  label={s.label}
                  selected={active === s.value}
                  onPress={() => setSection(s.value)}
                />
              ))}
            </View>
          </ScrollView>
        </View>
      }
    >
      {campus.loading ? (
        <LoadingState />
      ) : !viewer ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Social opens after verification"
          message="Once your university account is verified, you’ll see campus posts here."
        />
      ) : active === 'feed' ? (
        <View style={{ gap: spacing.md }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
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
            <Button label="New post" variant="outline" onPress={() => router.push('/posts/new')} />
          ) : null}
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
        <View style={{ gap: spacing.md }}>
          <Text color="textMuted">
            What’s happening around your campus community: discussions, recommendations, local
            happenings and campus notices.
          </Text>
          {canPost ? (
            <Button
              label="Post to Next Door"
              variant="outline"
              onPress={() => router.push({ pathname: '/posts/new', params: { nextDoor: '1' } })}
            />
          ) : null}
          <FeedList
            scope="next_door"
            viewer={viewer}
            timeZone={campus.timeZone}
            canModerate={canModerate}
            refreshKey={refreshKey}
            empty={{
              title: 'Next Door is quiet',
              message: 'Campus discussions, recommendations and notices will show up here.',
            }}
          />
        </View>
      ) : (
        <FriendFinderPanel userId={viewer.userId} refreshKey={refreshKey} />
      )}
    </Screen>
  );
}
