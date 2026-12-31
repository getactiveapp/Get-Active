import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { ActionSheet, type SheetAction } from '@/components/action-sheet';
import { Avatar } from '@/components/avatar';
import { LinkedText } from '@/components/linked-text';
import { OrgLogo } from '@/components/org-logo';
import { PostImage } from '@/components/post-image';
import { Badge, Button, Card, Notice, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { formatEventDay, formatEventTime } from '@/features/events';
import {
  deletePost,
  postAge,
  postModerationNotice,
  submitPostForScreening,
  type PostWithContext,
} from '@/features/posts';
import { blockMember, hidePost, likePost, sharePostOutside, unlikePost } from '@/features/social';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

/** The signed-in member, for likes, sharing, hiding, reporting and blocking. */
export interface PostViewer {
  userId: string;
  universityId: string;
  canInteract: boolean;
  canReport: boolean;
}

export interface PostCardProps {
  post: PostWithContext;
  timeZone: string;
  canEdit: boolean;
  canDelete: boolean;
  onDeleted: () => void;
  /** Called after the author re-runs the safety check, so the screen can reload. */
  onModerationChange?: () => void;
  /** Enables the like / share bar and the hide / report / block menu. */
  viewer?: PostViewer;
  /** After the member hides the post or blocks its author (defaults to onDeleted). */
  onHidden?: () => void;
  /** Why it's in the feed ("You’re going"), shown above the post. */
  reason?: string | null;
}

export function PostCard({
  post,
  timeZone,
  canEdit,
  canDelete,
  onDeleted,
  onModerationChange,
  viewer,
  onHidden,
  reason,
}: PostCardProps) {
  const { colors, spacing, minTouchTarget } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [liked, setLiked] = useState(post.liked);
  const [likeCount, setLikeCount] = useState(post.like_count);
  const [shareCount, setShareCount] = useState(post.share_count);
  const [liking, setLiking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const org = post.organization;
  const authorName = post.author?.display_name || 'Get Active member';
  const title = org ? org.name : authorName;
  const isAuthor = viewer?.userId === post.author_id;
  const hidden = onHidden ?? onDeleted;

  function fail(label: string) {
    return (e: unknown) => {
      logger.warn(label, e);
      setError(authErrorMessage(e));
    };
  }

  function confirmDelete() {
    Alert.alert('Delete post?', 'This removes the post for everyone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          setError(null);
          deletePost(post).then(onDeleted).catch(fail('Deleting post failed'));
        },
      },
    ]);
  }

  function toggleLike() {
    if (!viewer || liking) return;
    const next = !liked;
    setLiking(true);
    setError(null);
    setLiked(next);
    setLikeCount((n) => Math.max(0, n + (next ? 1 : -1)));
    (next ? likePost(post.id, viewer.userId) : unlikePost(post.id, viewer.userId))
      .catch((e: unknown) => {
        setLiked(!next);
        setLikeCount((n) => Math.max(0, n + (next ? -1 : 1)));
        fail('Liking post failed')(e);
      })
      .finally(() => setLiking(false));
  }

  function share() {
    setError(null);
    Alert.alert('Share post', undefined, [
      {
        text: 'Share outside Get Active',
        onPress: () => {
          sharePostOutside(post, title)
            .then((shared) => {
              if (shared) setShareCount((n) => n + 1);
            })
            .catch(fail('Sharing post failed'));
        },
      },
      {
        text: 'Send to a Friend Finder connection',
        onPress: () => router.push(`/posts/${post.id}/share`),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  function confirmBlock() {
    if (!viewer) return;
    Alert.alert(
      `Block ${authorName}?`,
      'You won’t see each other’s posts, and they can’t connect with you or share posts with you. They won’t be told.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            blockMember(post.author_id, viewer).then(hidden).catch(fail('Blocking member failed'));
          },
        },
      ],
    );
  }

  const menuActions: SheetAction[] = [];
  if (canEdit)
    menuActions.push({ text: 'Edit', onPress: () => router.push(`/posts/${post.id}/edit`) });
  if (viewer && !isAuthor) {
    menuActions.push({
      text: 'Hide from my feed',
      onPress: () => {
        hidePost(post.id, viewer.userId).then(hidden).catch(fail('Hiding post failed'));
      },
    });
    if (viewer.canReport) {
      menuActions.push({
        text: 'Report post',
        onPress: () => router.push({ pathname: '/report', params: { postId: post.id } }),
      });
      menuActions.push({
        text: `Report ${authorName}`,
        onPress: () =>
          router.push({
            pathname: '/report',
            params: { userId: post.author_id, name: authorName },
          }),
      });
    }
    menuActions.push({ text: `Block ${authorName}`, destructive: true, onPress: confirmBlock });
  }
  if (canDelete) menuActions.push({ text: 'Delete', destructive: true, onPress: confirmDelete });

  const showMenu = canEdit || canDelete || (viewer && !isAuthor);
  const moderation = post.moderation_status !== 'published' ? postModerationNotice(post) : null;
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  async function runCheck() {
    setChecking(true);
    setCheckError(null);
    try {
      await submitPostForScreening(post.id);
      onModerationChange?.();
    } catch (e) {
      logger.warn('Post safety check failed', e);
      setCheckError(
        'We couldn’t finish the safety check. Your post stays hidden from others. Try again.',
      );
    } finally {
      setChecking(false);
    }
  }
  const barButton = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    minHeight: minTouchTarget,
    paddingRight: spacing.lg,
  };

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        {reason || post.under_review_at ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            {post.under_review_at ? <Badge label="Under review" tone="yellow" /> : null}
            {reason && reason !== 'Next Door' ? <Badge label={reason} tone="brand" /> : null}
          </View>
        ) : null}
        {moderation ? (
          <View style={{ gap: spacing.sm }}>
            <Notice
              tone={moderation.tone === 'danger' ? 'error' : 'info'}
              title={moderation.title}
              message={moderation.message}
            />
            {isAuthor && post.moderation_status === 'screening' ? (
              <Button
                label="Run safety check"
                variant="outline"
                size="md"
                fullWidth={false}
                loading={checking}
                onPress={() => void runCheck()}
              />
            ) : null}
            {checkError ? <Notice tone="error" message={checkError} /> : null}
          </View>
        ) : null}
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
          {showMenu ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Post options"
              onPress={() => setMenuOpen(true)}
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
        {viewer ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingTop: spacing.xs,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={liked ? 'Unlike' : 'Like'}
              accessibilityState={{ selected: liked, disabled: !viewer.canInteract }}
              disabled={!viewer.canInteract}
              onPress={toggleLike}
              style={barButton}
            >
              <Ionicons
                name={liked ? 'heart' : 'heart-outline'}
                size={22}
                color={liked ? colors.primary : colors.textMuted}
              />
              <Text variant="bodyStrong" color={liked ? 'primary' : 'textMuted'}>
                {likeCount > 0 ? String(likeCount) : 'Like'}
              </Text>
            </Pressable>
            {viewer.canInteract ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Share"
                onPress={share}
                style={barButton}
              >
                <Ionicons name="arrow-redo-outline" size={22} color={colors.textMuted} />
                <Text variant="bodyStrong" color="textMuted">
                  {shareCount > 0 ? String(shareCount) : 'Share'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {error ? <Notice tone="error" message={error} /> : null}
      </View>
      <ActionSheet
        visible={menuOpen}
        title="Post"
        actions={menuActions}
        onClose={() => setMenuOpen(false)}
      />
    </Card>
  );
}
