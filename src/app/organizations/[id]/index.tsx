import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { EventCard } from '@/components/event-card';
import { LinkedText } from '@/components/linked-text';
import { followerText } from '@/components/organization-card';
import { OrgLogo } from '@/components/org-logo';
import { PostCard } from '@/components/post-card';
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
import { eventPhase, useCampus } from '@/features/events';
import {
  deleteOrganization,
  followOrganization,
  getOrganization,
  instagramUrl,
  isFollowing,
  listOfficers,
  listOrganizationEvents,
  myOrganizations,
  organizationCategoryLabel,
  removeOfficer,
  setOrganizationSuspended,
  unfollowOrganization,
} from '@/features/organizations';
import { POSTS_PAGE_SIZE, canDeletePost, listPosts, type PostWithContext } from '@/features/posts';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

async function load(id: string, userId: string) {
  const org = await getOrganization(id);
  if (!org) return null;
  const [following, officers, events, posts, mine] = await Promise.all([
    isFollowing(id, userId),
    listOfficers(id),
    listOrganizationEvents(id),
    listPosts({ organizationId: id }),
    myOrganizations(),
  ]);
  return { org, following, officers, events, posts, managing: mine.some((o) => o.id === id) };
}

function ContactRow({ icon, label, url }: { icon: IconName; label: string; url: string }) {
  const { colors, spacing, minTouchTarget } = useTheme();
  const [failed, setFailed] = useState(false);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() =>
        void Linking.openURL(url).catch((e: unknown) => {
          logger.warn('Opening contact link failed', e);
          setFailed(true);
        })
      }
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
        minHeight: minTouchTarget,
      }}
    >
      <Ionicons name={icon} size={20} color={colors.primary} />
      <Text style={{ flex: 1, color: colors.primary }}>{label}</Text>
      {failed ? (
        <Text variant="caption" color="danger">
          Can’t open on this phone
        </Text>
      ) : null}
    </Pressable>
  );
}

export default function OrganizationScreen() {
  const { colors, spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const userId = campus.profile?.id ?? null;
  const result = useQuery(
    id && userId ? `organization:${id}:${userId}` : null,
    () => load(id ?? '', userId ?? ''),
    'We couldn’t load this organization.',
    { keepPrevious: true },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [olderPosts, setOlderPosts] = useState<{ rows: PostWithContext[]; done: boolean }>({
    rows: [],
    done: false,
  });
  const [loadingPosts, setLoadingPosts] = useState(false);

  if (campus.loading || result.status === 'idle' || result.status === 'loading') {
    return <LoadingState />;
  }
  if (result.status === 'error') {
    return (
      <ErrorState message={result.message} retry={{ label: 'Try again', onPress: result.reload }} />
    );
  }
  if (!result.data) {
    return (
      <EmptyState
        icon="people-outline"
        title="Organization not available"
        message="It may have been removed, suspended, or isn’t visible to your account."
      />
    );
  }
  const { org, following, officers, events, posts, managing } = result.data;
  const isAdmin = permissions.has('roles.manage');
  const isOwner = org.owner_id === userId || isAdmin;
  const canManage = managing || isAdmin;
  const canAnalytics = canManage && (permissions.has('analytics.view_own_events') || isAdmin);
  const suspended = org.status === 'suspended';
  const tz = campus.timeZone;
  const upcoming = events.filter((e) => ['upcoming', 'live', 'draft'].includes(eventPhase(e)));
  const past = events
    .filter((e) => !['upcoming', 'live', 'draft'].includes(eventPhase(e)))
    .reverse()
    .slice(0, 5);
  const allPosts = [...posts, ...olderPosts.rows];
  const canLoadMorePosts = posts.length === POSTS_PAGE_SIZE && !olderPosts.done;
  const managedIds = managing ? [org.id] : [];
  const amOfficer = officers.some((o) => o.user_id === userId && o.role === 'officer');

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      result.reload();
    } catch (e) {
      logger.warn(label, e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadMorePosts() {
    const last = allPosts[allPosts.length - 1];
    if (!last) return;
    setLoadingPosts(true);
    try {
      const next = await listPosts({ organizationId: org.id, before: last.created_at });
      setOlderPosts((p) => ({ rows: [...p.rows, ...next], done: next.length < POSTS_PAGE_SIZE }));
    } catch (e) {
      logger.warn('Loading more posts failed', e);
      setError(authErrorMessage(e));
    } finally {
      setLoadingPosts(false);
    }
  }

  function confirmDelete() {
    Alert.alert(
      `Delete ${org.name}?`,
      'Its profile and posts are removed. Its events stay, still labeled with its name.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () =>
            void run('Deleting organization failed', async () => {
              await deleteOrganization(org);
              router.replace('/organizations');
            }),
        },
      ],
    );
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={result.reload} keyboardAware>
      <Stack.Screen options={{ title: org.name }} />
      <View style={{ alignItems: 'center', gap: spacing.sm }}>
        <OrgLogo path={org.logo_path} name={org.name} size={104} />
        <Text variant="heading" align="center">
          {org.name}
        </Text>
        <Text color="textMuted" align="center">
          {organizationCategoryLabel(org.category)} · {followerText(org.follower_count)}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: spacing.xs,
            justifyContent: 'center',
          }}
        >
          {org.kind === 'university' ? <Badge label="School organization" tone="blue" /> : null}
          {managing ? <Badge label="You manage this" tone="green" /> : null}
          {suspended ? <Badge label="Suspended" tone="orange" /> : null}
        </View>
      </View>

      {suspended ? (
        <Notice
          tone="error"
          title="Suspended by a University Admin"
          message={`Hidden from campus until it’s restored. Reason: ${org.suspended_reason ?? ''}`}
        />
      ) : (
        <Button
          label={following ? 'Following' : 'Follow'}
          variant={following ? 'outline' : 'primary'}
          loading={busy}
          leftIcon={
            following ? <Ionicons name="checkmark" size={18} color={colors.text} /> : undefined
          }
          accessibilityHint={
            following
              ? 'Stop getting this organization’s new events and posts'
              : 'Get its new events and posts'
          }
          onPress={() =>
            void run('Following failed', () =>
              following
                ? unfollowOrganization(org.id, userId ?? '')
                : followOrganization(org.id, userId ?? ''),
            )
          }
        />
      )}
      {error ? <Notice tone="error" message={error} /> : null}

      {canManage ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading">Manage</Text>
            {!suspended ? (
              <>
                <Button
                  label="New post"
                  size="md"
                  onPress={() => router.push(`/posts/new?organizationId=${org.id}`)}
                />
                <Button
                  label="New event"
                  size="md"
                  variant="secondary"
                  onPress={() => router.push(`/events/new?organizationId=${org.id}`)}
                />
              </>
            ) : null}
            <Button
              label="Edit profile"
              size="md"
              variant="outline"
              onPress={() => router.push(`/organizations/${org.id}/edit`)}
            />
            <Button
              label="Officers"
              size="md"
              variant="outline"
              onPress={() => router.push(`/organizations/${org.id}/officers`)}
            />
            {canAnalytics ? (
              <Button
                label="Analytics"
                size="md"
                variant="outline"
                onPress={() => router.push(`/organizations/${org.id}/analytics`)}
              />
            ) : null}
            {amOfficer ? (
              <Button
                label="Leave as officer"
                size="md"
                variant="ghost"
                onPress={() =>
                  void run('Leaving failed', async () => {
                    await removeOfficer(org.id, userId ?? '');
                  })
                }
              />
            ) : null}
            {isOwner ? (
              <Button
                label="Delete organization"
                size="md"
                variant="ghost"
                onPress={confirmDelete}
              />
            ) : null}
          </View>
        </Card>
      ) : null}

      {isAdmin ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading">University Admin</Text>
            {suspended ? (
              <Button
                label="Restore organization"
                size="md"
                loading={busy}
                onPress={() =>
                  void run('Restoring failed', () => setOrganizationSuspended(org.id, false, ''))
                }
              />
            ) : suspendOpen ? (
              <>
                <Input
                  label="Reason (the owner sees this)"
                  value={reason}
                  onChangeText={setReason}
                  maxLength={300}
                />
                <Button
                  label="Suspend organization"
                  size="md"
                  variant="danger"
                  loading={busy}
                  disabled={!reason.trim()}
                  onPress={() =>
                    void run('Suspending failed', async () => {
                      await setOrganizationSuspended(org.id, true, reason);
                      setSuspendOpen(false);
                      setReason('');
                    })
                  }
                />
                <Button
                  label="Cancel"
                  size="md"
                  variant="ghost"
                  onPress={() => setSuspendOpen(false)}
                />
              </>
            ) : (
              <Button
                label="Suspend organization"
                size="md"
                variant="outline"
                onPress={() => setSuspendOpen(true)}
              />
            )}
            <Text variant="caption" color="textMuted">
              Suspending hides the organization from campus and stops new posts and events. It’s
              recorded in the audit log.
            </Text>
          </View>
        </Card>
      ) : null}

      {org.description ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="subheading">About</Text>
          <LinkedText>{org.description}</LinkedText>
        </View>
      ) : null}

      {org.contact_email || org.contact_phone || org.website_url || org.instagram_handle ? (
        <View style={{ gap: spacing.xxs }}>
          <Text variant="subheading">Contact</Text>
          {org.contact_email ? (
            <ContactRow
              icon="mail-outline"
              label={org.contact_email}
              url={`mailto:${org.contact_email}`}
            />
          ) : null}
          {org.contact_phone ? (
            <ContactRow
              icon="call-outline"
              label={org.contact_phone}
              url={`tel:${org.contact_phone.replace(/[^0-9+]/g, '')}`}
            />
          ) : null}
          {org.website_url ? (
            <ContactRow
              icon="globe-outline"
              label={org.website_url.replace(/^https:\/\//, '')}
              url={org.website_url}
            />
          ) : null}
          {org.instagram_handle ? (
            <ContactRow
              icon="logo-instagram"
              label={`@${org.instagram_handle}`}
              url={instagramUrl(org.instagram_handle)}
            />
          ) : null}
        </View>
      ) : null}

      {officers.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Officers</Text>
          {officers.map((o) => (
            <Pressable
              key={o.user_id}
              accessibilityRole="button"
              accessibilityLabel={`${o.display_name}, ${o.role === 'owner' ? 'owner' : 'officer'}`}
              onPress={() => router.push(`/members/${o.user_id}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}
            >
              <Avatar path={o.avatar_path} name={o.display_name} size={36} />
              <Text style={{ flex: 1 }}>{o.display_name}</Text>
              <Text variant="caption" color="textMuted">
                {o.role === 'owner' ? 'Owner' : 'Officer'}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <Text variant="subheading">Upcoming events</Text>
        {upcoming.length ? (
          upcoming.map((e) => <EventCard key={e.id} event={e} timeZone={tz} />)
        ) : (
          <Text color="textMuted">No upcoming events.</Text>
        )}
      </View>
      {past.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Recent events</Text>
          {past.map((e) => (
            <EventCard key={e.id} event={e} timeZone={tz} />
          ))}
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <Text variant="subheading">Posts</Text>
        {allPosts.length ? (
          allPosts.map((p) => (
            <PostCard
              key={p.id}
              post={p}
              timeZone={tz}
              canEdit={p.author_id === userId}
              canDelete={canDeletePost(p, {
                userId: userId ?? '',
                managedOrgIds: managedIds,
                canModerate: permissions.has('posts.moderate'),
              })}
              onDeleted={() => {
                setOlderPosts({ rows: [], done: false });
                result.reload();
              }}
            />
          ))
        ) : (
          <Text color="textMuted">No posts yet.</Text>
        )}
        {canLoadMorePosts ? (
          <Button
            label="Older posts"
            variant="ghost"
            loading={loadingPosts}
            onPress={() => void loadMorePosts()}
          />
        ) : null}
      </View>
    </Screen>
  );
}
