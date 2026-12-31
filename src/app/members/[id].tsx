import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { OrganizationCard } from '@/components/organization-card';
import { PostCard } from '@/components/post-card';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { categoryAccent } from '@/features/events';
import { loadInterestCatalog, loadMemberInterests } from '@/features/interests';
import { listMemberOrganizations } from '@/features/organizations';
import { canDeletePost, listPosts } from '@/features/posts';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { blockMember, usePostViewer } from '@/features/social';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function loadMember(id: string) {
  if (!supabase) throw new Error('Backend not configured');
  // RLS returns the row only for verified members of the same university.
  const { data, error } = await supabase
    .from('profiles')
    .select(
      'id, display_name, username, account_type, bio, job_title, graduation_year, avatar_path',
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [catalog, keys, organizations, posts] = await Promise.all([
    loadInterestCatalog(),
    loadMemberInterests(id),
    listMemberOrganizations(id),
    listPosts({ authorId: id, personalOnly: true }),
  ]);
  return {
    member: data,
    interests: catalog.filter((i) => keys.includes(i.key)),
    organizations,
    posts,
  };
}

export default function MemberScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { viewer, campus, permissions } = usePostViewer();
  const [actionError, setActionError] = useState<string | null>(null);
  const result = useQuery(
    id ? `member:${id}` : null,
    () => loadMember(id ?? ''),
    'We couldn’t load this profile.',
    { keepPrevious: true },
  );

  if (result.status === 'idle' || result.status === 'loading') return <LoadingState />;
  if (result.status === 'error') {
    return (
      <ErrorState message={result.message} retry={{ label: 'Try again', onPress: result.reload }} />
    );
  }
  if (!result.data) {
    return (
      <EmptyState
        icon="person-outline"
        title="Profile not available"
        message="This member isn’t at your university or their account isn’t verified."
      />
    );
  }
  const { member: m, interests, organizations, posts } = result.data;
  const viewerId = campus.profile?.id ?? '';
  const isMe = viewerId === m.id;

  function confirmBlock() {
    if (!viewer) return;
    Alert.alert(
      `Block ${m.display_name}?`,
      'You won’t see each other’s posts, and they can’t connect with you or share posts with you. They won’t be told.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            setActionError(null);
            blockMember(m.id, viewer)
              .then(() => router.back())
              .catch((e: unknown) => {
                logger.warn('Blocking member failed', e);
                setActionError(authErrorMessage(e));
              });
          },
        },
      ],
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={result.reload}>
      <Stack.Screen options={{ title: m.display_name }} />
      <View style={{ alignItems: 'center', gap: spacing.sm }}>
        <Avatar path={m.avatar_path} name={m.display_name} size={96} />
        <Text variant="heading" align="center">
          {m.display_name}
        </Text>
        {m.username ? <Text color="textMuted">@{m.username}</Text> : null}
        <Badge label={ACCOUNT_TYPE_LABELS[m.account_type]} />
      </View>
      {m.job_title || m.graduation_year || m.bio ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            {m.job_title ? <Text>{m.job_title}</Text> : null}
            {m.graduation_year ? <Text color="textMuted">Class of {m.graduation_year}</Text> : null}
            {m.bio ? <Text>{m.bio}</Text> : null}
          </View>
        </Card>
      ) : null}
      {interests.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Interests</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {interests.map((i) => (
              <Badge key={i.key} label={i.label} accent={categoryAccent(i.category)} />
            ))}
          </View>
        </View>
      ) : null}
      {organizations.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Organizations</Text>
          {organizations.map((o) => (
            <OrganizationCard key={o.id} org={o} />
          ))}
        </View>
      ) : null}
      {posts.length || (isMe && permissions.has('posts.create')) ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Posts</Text>
          {isMe && permissions.has('posts.create') ? (
            <Button
              label="Post an update"
              variant="outline"
              onPress={() => router.push('/posts/new')}
            />
          ) : null}
          {posts.map((p) => (
            <PostCard
              key={p.id}
              post={p}
              timeZone={campus.timeZone}
              viewer={viewer}
              canEdit={p.author_id === viewerId}
              canDelete={canDeletePost(p, {
                userId: viewerId,
                managedOrgIds: [],
                canModerate: permissions.has('posts.moderate'),
              })}
              onDeleted={result.reload}
            />
          ))}
        </View>
      ) : null}
      {!isMe && viewer ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {viewer.canReport ? (
            <Button
              label="Report"
              variant="ghost"
              size="md"
              fullWidth={false}
              onPress={() =>
                router.push({ pathname: '/report', params: { userId: m.id, name: m.display_name } })
              }
            />
          ) : null}
          <Button
            label="Block"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={confirmBlock}
          />
        </View>
      ) : null}
      {actionError ? <Notice tone="error" message={actionError} /> : null}
    </Screen>
  );
}
