import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { ContactReview } from '@/components/contact-review';
import { EventCard } from '@/components/event-card';
import { LinkedText } from '@/components/linked-text';
import { OrgLogo } from '@/components/org-logo';
import { PostCard } from '@/components/post-card';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  ListGroup,
  ListRow,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { eventPhase, useCampus } from '@/features/events';
import {
  deleteOrganization,
  getOrganization,
  getOrganizationContact,
  instagramUrl,
  listOfficers,
  listOrganizationEvents,
  myOrganizations,
  officerRoleLabel,
  organizationCategoryLabel,
  removeOfficer,
  setOrganizationSuspended,
} from '@/features/organizations';
import { POSTS_PAGE_SIZE, canDeletePost, listPosts, type PostWithContext } from '@/features/posts';
import { usePermissions } from '@/features/rbac';
import { usePostViewer } from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

async function load(id: string) {
  const org = await getOrganization(id);
  if (!org) return null;
  const [officers, events, posts, mine, contact] = await Promise.all([
    listOfficers(id),
    listOrganizationEvents(id),
    listPosts({ organizationId: id }),
    myOrganizations(),
    getOrganizationContact(id),
  ]);
  return { org, officers, events, posts, contact, managing: mine.some((o) => o.id === id) };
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
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const { viewer } = usePostViewer();
  const userId = campus.profile?.id ?? null;
  const result = useQuery(
    id && userId ? `organization:${id}:${userId}` : null,
    () => load(id ?? ''),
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
  const { org, officers, events, posts, contact, managing } = result.data;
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
          {organizationCategoryLabel(org.category)}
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
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}

      {canManage ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Manage</Text>
          {!suspended ? (
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Button
                  label="Post an update"
                  size="md"
                  onPress={() => router.push(`/posts/new?organizationId=${org.id}`)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  label="Host an event"
                  size="md"
                  variant="outline"
                  onPress={() => router.push(`/events/new?organizationId=${org.id}`)}
                />
              </View>
            </View>
          ) : null}
          <ListGroup>
            <ListRow
              label="Edit organization"
              subtitle="Name, description, logo and contact details"
              icon="create-outline"
              onPress={() => router.push(`/organizations/${org.id}/edit`)}
            />
            <ListRow
              label="Officers"
              subtitle="See who manages this organization"
              icon="people-outline"
              onPress={() => router.push(`/organizations/${org.id}/officers`)}
            />
            {canAnalytics ? (
              <ListRow
                label="Analytics"
                icon="bar-chart-outline"
                onPress={() => router.push(`/organizations/${org.id}/analytics`)}
              />
            ) : null}
          </ListGroup>
          {amOfficer || isOwner ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {amOfficer ? (
                <Button
                  label="Leave as officer"
                  size="md"
                  variant="ghost"
                  fullWidth={false}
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
                  fullWidth={false}
                  onPress={confirmDelete}
                />
              ) : null}
            </View>
          ) : null}
        </View>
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
            {contact && contact.status === 'pending' ? (
              <View style={{ gap: spacing.sm }}>
                <Text variant="bodyStrong">Contact details waiting for review</Text>
                <ContactReview
                  organizationId={org.id}
                  contact={contact}
                  onReviewed={result.reload}
                />
              </View>
            ) : null}
          </View>
        </Card>
      ) : null}

      {org.description ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="subheading">About</Text>
          <LinkedText>{org.description}</LinkedText>
        </View>
      ) : null}

      {contact ? (
        <View style={{ gap: spacing.xxs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text variant="subheading">Contact</Text>
            {contact.status === 'pending' ? <Badge label="Pending approval" tone="orange" /> : null}
            {contact.status === 'rejected' ? <Badge label="Not approved" tone="orange" /> : null}
          </View>
          {contact.status !== 'approved' ? (
            <Text variant="caption" color="textMuted">
              {contact.status === 'pending'
                ? 'Waiting for a University Admin to approve these contact details. Only the organization’s managers and admins can see them until then.'
                : `A University Admin didn’t approve these contact details${
                    contact.review_reason ? `: ${contact.review_reason}` : '.'
                  } Only the organization’s managers and admins can see them. Edit them to send them for review again.`}
            </Text>
          ) : null}
          {contact.contact_email ? (
            <ContactRow
              icon="mail-outline"
              label={contact.contact_email}
              url={`mailto:${contact.contact_email}`}
            />
          ) : null}
          {contact.website_url ? (
            <ContactRow
              icon="globe-outline"
              label={contact.website_url.replace(/^https:\/\//, '')}
              url={contact.website_url}
            />
          ) : null}
          {contact.instagram_handle ? (
            <ContactRow
              icon="logo-instagram"
              label={`@${contact.instagram_handle}`}
              url={instagramUrl(contact.instagram_handle)}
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
              accessibilityLabel={`${o.display_name}, ${officerRoleLabel(o.role, o.account_type).toLowerCase()}`}
              onPress={() => router.push(`/members/${o.user_id}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}
            >
              <Avatar path={o.avatar_path} name={o.display_name} size={36} />
              <Text style={{ flex: 1 }}>{o.display_name}</Text>
              <Text variant="caption" color="textMuted">
                {officerRoleLabel(o.role, o.account_type)}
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
              viewer={viewer}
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
