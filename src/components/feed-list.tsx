import { useState } from 'react';
import { View } from 'react-native';

import { PostCard, type PostViewer } from '@/components/post-card';
import { Button, EmptyState, LoadingState, Notice, ResponsiveGrid } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { canDeletePost } from '@/features/posts';
import { FEED_PAGE_SIZE, type FeedPost, type FeedScope, loadFeed } from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';

export interface FeedListProps {
  scope: FeedScope;
  viewer: PostViewer;
  timeZone: string;
  canModerate: boolean;
  /** Changes when the parent wants a refresh (pull to refresh). */
  refreshKey: number;
  empty: { title: string; message: string };
}

/** One campus feed (or Next Door) with paging. Hidden or removed posts drop out locally. */
export function FeedList({
  scope,
  viewer,
  timeZone,
  canModerate,
  refreshKey,
  empty,
}: FeedListProps) {
  const { spacing } = useTheme();
  const { columns } = useResponsive();
  const key = `feed:${scope}:${refreshKey}`;
  const first = useQuery(key, () => loadFeed(scope), 'We couldn’t load posts. Pull to try again.', {
    keepPrevious: true,
  });
  const [more, setMore] = useState<{ key: string; rows: FeedPost[]; done: boolean }>({
    key: '',
    rows: [],
    done: false,
  });
  const [removed, setRemoved] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  if (first.status === 'idle' || first.status === 'loading') return <LoadingState />;
  if (first.status === 'error') return <Notice tone="error" message={first.message} />;

  const extra = more.key === key ? more : { rows: [], done: false };
  const gone = new Set(removed.key === key ? removed.ids : []);
  const fetched = [...first.data, ...extra.rows];
  const rows = fetched.filter((p, i) => !gone.has(p.id) && fetched.indexOf(p) === i);
  const canLoadMore = !extra.done && first.data.length === FEED_PAGE_SIZE;
  const drop = (id: string) =>
    setRemoved((r) => ({ key, ids: [...(r.key === key ? r.ids : []), id] }));

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await loadFeed(scope, fetched.length);
      setMore({ key, rows: [...extra.rows, ...next], done: next.length < FEED_PAGE_SIZE });
    } catch (e) {
      logger.warn('Loading more posts failed', e);
      setMoreError(authErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  if (!rows.length) {
    return (
      <EmptyState
        icon="chatbubbles-outline"
        accent="green"
        title={empty.title}
        message={empty.message}
      />
    );
  }

  return (
    <View style={{ gap: spacing.md }}>
      <ResponsiveGrid columns={columns('posts')} gap={spacing.md}>
        {rows.map((p) => (
          <PostCard
            key={p.id}
            post={p}
            reason={scope === 'for_you' ? p.reason : null}
            timeZone={timeZone}
            viewer={viewer}
            canEdit={p.author_id === viewer.userId}
            canDelete={canDeletePost(p, {
              userId: viewer.userId,
              managedOrgIds: [],
              canModerate,
            })}
            onDeleted={() => drop(p.id)}
          />
        ))}
      </ResponsiveGrid>
      {moreError ? <Notice tone="error" message={moreError} /> : null}
      {canLoadMore ? (
        <Button
          label="More posts"
          variant="ghost"
          loading={loadingMore}
          onPress={() => void loadMore()}
        />
      ) : null}
    </View>
  );
}
