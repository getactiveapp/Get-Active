import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { LinkedText } from '@/components/linked-text';
import { OrgLogo } from '@/components/org-logo';
import { PostImage } from '@/components/post-image';
import { Card, Notice, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { formatEventDay, formatEventTime } from '@/features/events';
import { deletePost, postAge, type PostWithContext } from '@/features/posts';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export interface PostCardProps {
  post: PostWithContext;
  timeZone: string;
  canEdit: boolean;
  canDelete: boolean;
  onDeleted: () => void;
}

export function PostCard({ post, timeZone, canEdit, canDelete, onDeleted }: PostCardProps) {
  const { colors, spacing, minTouchTarget } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const org = post.organization;
  const authorName = post.author?.display_name || 'Get Active member';
  const title = org ? org.name : authorName;

  function confirmDelete() {
    Alert.alert('Delete post?', 'This removes the post for everyone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          setError(null);
          deletePost(post)
            .then(onDeleted)
            .catch((e: unknown) => {
              logger.warn('Deleting post failed', e);
              setError(authErrorMessage(e));
            });
        },
      },
    ]);
  }

  function openMenu() {
    const actions: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [];
    if (canEdit)
      actions.push({ text: 'Edit', onPress: () => router.push(`/posts/${post.id}/edit`) });
    if (canDelete) actions.push({ text: 'Delete', style: 'destructive', onPress: confirmDelete });
    actions.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Post', undefined, actions);
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={org ? `Open ${org.name}` : `Open ${authorName}’s profile`}
            onPress={() =>
              router.push(org ? `/organizations/${org.id}` : `/members/${post.author_id}`)
            }
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}
          >
            {org ? (
              <OrgLogo path={org.logo_path} name={org.name} size={40} />
            ) : (
              <Avatar path={post.author?.avatar_path ?? null} name={authorName} size={40} />
            )}
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {title}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                {org ? `${authorName} · ` : ''}
                {postAge(post.created_at, timeZone)}
                {post.edited_at ? ' · Edited' : ''}
              </Text>
            </View>
          </Pressable>
          {canEdit || canDelete ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Post options"
              onPress={openMenu}
              hitSlop={8}
              style={{
                minWidth: minTouchTarget,
                minHeight: minTouchTarget,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <LinkedText>{post.body}</LinkedText>
        <PostImage path={post.image_path} />
        {post.event ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open event ${post.event.title}`}
            onPress={() => router.push(`/events/${post.event?.id ?? ''}`)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
              padding: spacing.md,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surfaceAlt : colors.background,
            })}
          >
            <Ionicons name="calendar-outline" size={20} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {post.event.title}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                {formatEventDay(new Date(post.event.starts_at), timeZone)},{' '}
                {formatEventTime(new Date(post.event.starts_at), timeZone)} ·{' '}
                {post.event.location_name}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
        {error ? <Notice tone="error" message={error} /> : null}
      </View>
    </Card>
  );
}
