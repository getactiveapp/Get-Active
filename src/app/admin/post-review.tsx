import { useState } from 'react';
import { View } from 'react-native';

import { PostImage } from '@/components/post-image';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { listPostReviewQueue, moderateHeldPost, type PostReviewRow } from '@/features/posts';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const QUEUE_LABEL: Record<string, string> = {
  held: 'Held by the safety check',
  check_unavailable: 'Safety check couldn’t run',
  stuck: 'Safety check didn’t finish',
};

function screeningLabels(screening: unknown): string[] {
  const s = screening as { rule?: { labels?: unknown }; ai?: { categories?: unknown } } | null;
  const out = [
    ...(Array.isArray(s?.rule?.labels) ? s.rule.labels : []),
    ...(Array.isArray(s?.ai?.categories) ? s.ai.categories : []),
  ];
  return [...new Set(out.filter((x): x is string => typeof x === 'string'))];
}

/**
 * Phase 15: posts held by the pre-publish safety check wait here. Moderators approve (publish) or
 * reject them; rejecting needs a reason, and every decision is written to the audit log. The
 * database checks the moderator permission again.
 */
export default function PostReviewScreen() {
  const { spacing } = useTheme();
  const { permissions, status } = usePermissions();
  const canModerate = permissions.has('posts.moderate') || permissions.has('moderation.manage');
  const data = useQuery(
    canModerate ? 'post-review' : null,
    listPostReviewQueue,
    'We couldn’t load posts waiting for review.',
    { keepPrevious: true },
  );

  if (status === 'loading' || status === 'idle') return <LoadingState />;
  if (!canModerate) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="For moderators"
        message="Only moderators can review posts."
      />
    );
  }
  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const queue = data.data;
  return (
    <Screen edges={['left', 'right']} keyboardAware refreshing={false} onRefresh={data.reload}>
      <Text color="textMuted">
        Posts are checked before they go live. Held posts stay hidden from other members until you
        decide.
      </Text>
      {queue.length === 0 ? (
        <EmptyState
          icon="shield-checkmark-outline"
          title="All clear"
          message="No posts are waiting for review."
        />
      ) : (
        <View style={{ gap: spacing.md }}>
          {queue.map((q) => (
            <QueueItem key={q.post_id} item={q} onDone={data.reload} />
          ))}
        </View>
      )}
    </Screen>
  );
}

function QueueItem({ item: q, onDone }: { item: PostReviewRow; onDone: () => void }) {
  const { spacing } = useTheme();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const labels = screeningLabels(q.screening);

  async function decide(action: 'approve' | 'reject') {
    if (action === 'reject' && !note.trim()) {
      setError('Add a reason for rejecting this post. The author will see it.');
      return;
    }
    setBusy(action);
    setError(null);
    try {
      await moderateHeldPost(q.post_id, action, note);
      onDone();
    } catch (e) {
      logger.warn('Post review ' + action + ' failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        <Badge label={QUEUE_LABEL[q.queue_reason] ?? q.queue_reason} tone="yellow" />
        {q.organization_name ? <Badge label={q.organization_name} tone="neutral" /> : null}
      </View>
      <Text>{q.body}</Text>
      {q.image_path ? <PostImage path={q.image_path} localUri={null} /> : null}
      <Text variant="caption" color="textMuted">
        By {q.author_name} · {new Date(q.submitted_at ?? q.created_at).toLocaleString('en-US')}
      </Text>
      {labels.length ? <Text color="textMuted">Safety check: {labels.join(', ')}</Text> : null}
      <Input
        label="Reason (required to reject; the author sees it)"
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
        style={{ minHeight: 60, textAlignVertical: 'top' }}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Button
          label="Approve"
          size="md"
          fullWidth={false}
          loading={busy === 'approve'}
          onPress={() => void decide('approve')}
        />
        <Button
          label="Reject"
          variant="danger"
          size="md"
          fullWidth={false}
          loading={busy === 'reject'}
          onPress={() => void decide('reject')}
        />
      </View>
      {error ? <Notice tone="error" message={error} /> : null}
    </Card>
  );
}
