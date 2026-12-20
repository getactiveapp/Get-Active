import { router, useLocalSearchParams } from 'expo-router';

import { PostCard } from '@/components/post-card';
import { EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { canDeletePost, getPost } from '@/features/posts';
import { usePostViewer } from '@/features/social';
import { useQuery } from '@/lib/use-query';

/** One post (opened from a share notification, a link or search). */
export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { viewer, campus, permissions } = usePostViewer();
  const post = useQuery(
    id ? `post:${id}` : null,
    () => getPost(id ?? ''),
    'We couldn’t load this post.',
  );

  if (post.status === 'idle' || post.status === 'loading' || campus.loading)
    return <LoadingState />;
  if (post.status === 'error')
    return (
      <ErrorState message={post.message} retry={{ label: 'Try again', onPress: post.reload }} />
    );
  if (!post.data) {
    return (
      <EmptyState
        icon="document-outline"
        title="Post not available"
        message="It may have been removed, or it isn’t shown to your account."
      />
    );
  }
  const p = post.data;
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/social'));
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={post.reload}>
      <PostCard
        post={p}
        timeZone={campus.timeZone}
        viewer={viewer}
        canEdit={p.author_id === viewer?.userId}
        canDelete={canDeletePost(p, {
          userId: viewer?.userId ?? '',
          managedOrgIds: [],
          canModerate: permissions.has('posts.moderate'),
        })}
        onDeleted={leave}
        onModerationChange={post.reload}
      />
    </Screen>
  );
}
