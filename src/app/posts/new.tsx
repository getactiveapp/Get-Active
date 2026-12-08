import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Chip } from '@/components/chip';
import { PostImage } from '@/components/post-image';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { eventPhase, listHostedEvents, useCampus } from '@/features/events';
import { listOrganizationEvents, myOrganizations } from '@/features/organizations';
import { POST_MAX_LENGTH, createPost, uploadPostImage, validatePostBody } from '@/features/posts';
import { NEXT_DOOR_TOPICS, type NextDoorTopic } from '@/features/social';
import { PhotoPermissionError, pickPhoto } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

async function loadChoices(userId: string) {
  const [orgs, hosted] = await Promise.all([myOrganizations(), listHostedEvents(userId)]);
  return { orgs: orgs.filter((o) => o.status === 'active'), hosted };
}

const linkable = (events: Event[]) =>
  events.filter((e) => e.status === 'published' && ['upcoming', 'live'].includes(eventPhase(e)));

/** Spec §16, §26: only Active Members, Faculty, Staff, Active Alum (and admins) post. */
export default function NewPostScreen() {
  const { spacing } = useTheme();
  const params = useLocalSearchParams<{ organizationId?: string; nextDoor?: string }>();
  const campus = useCampus();
  const { permissions, status } = usePermissions();
  const userId = campus.profile?.id ?? null;
  const choices = useQuery(
    userId ? `post-choices:${userId}` : null,
    () => loadChoices(userId ?? ''),
    'We couldn’t load your organizations.',
  );
  const [orgId, setOrgId] = useState<string | null>(params.organizationId ?? null);
  const orgEvents = useQuery(
    orgId ? `org-events:${orgId}` : null,
    () => listOrganizationEvents(orgId ?? ''),
    'We couldn’t load the organization’s events.',
  );
  const [topic, setTopic] = useState<NextDoorTopic | null>(
    params.nextDoor === '1' ? 'discussion' : null,
  );
  const [body, setBody] = useState('');
  const [eventId, setEventId] = useState<string | null>(null);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (campus.loading || status === 'loading' || status === 'idle') return <LoadingState />;
  const profile = campus.profile;
  if (!profile?.university_id || !permissions.has('posts.create')) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Posting isn’t available"
        message="Active Members, Faculty, Staff and Active Alum can publish posts."
      />
    );
  }
  if (choices.status === 'idle' || choices.status === 'loading') return <LoadingState />;
  if (choices.status === 'error') {
    return (
      <ErrorState
        message={choices.message}
        retry={{ label: 'Try again', onPress: choices.reload }}
      />
    );
  }
  const { orgs, hosted } = choices.data;
  const selectedOrg = orgs.find((o) => o.id === orgId) ?? null;
  const events = linkable(orgId ? (orgEvents.status === 'ready' ? orgEvents.data : []) : hosted);
  const universityId = profile.university_id;

  async function choosePhoto() {
    setError(null);
    try {
      const uri = await pickPhoto('library', [4, 3]);
      if (uri) setImageUri(uri);
    } catch (e) {
      logger.warn('Choosing a post photo failed', e);
      setError(e instanceof PhotoPermissionError ? e.message : 'We couldn’t open your photos.');
    }
  }

  async function submit() {
    const invalid = validatePostBody(body);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const post = await createPost(
        { body, organizationId: selectedOrg?.id ?? null, eventId, nextDoorTopic: topic },
        { userId: profile?.id ?? '', universityId },
      );
      if (imageUri) {
        try {
          await uploadPostImage(post, imageUri);
        } catch (imageError) {
          logger.warn('Post photo upload failed', imageError);
          Alert.alert('Posted', 'The photo didn’t upload. You can add it from Edit.');
        }
      }
      if (router.canGoBack()) router.back();
      else if (selectedOrg) router.replace(`/organizations/${selectedOrg.id}`);
      else router.replace(`/members/${profile?.id ?? ''}`);
    } catch (e) {
      logger.warn('Creating post failed', e);
      setError(authErrorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      {orgs.length ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Post as</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Chip
              role="radio"
              label={profile.display_name || 'Yourself'}
              selected={orgId === null}
              onPress={() => {
                setOrgId(null);
                setEventId(null);
              }}
            />
            {orgs.map((o) => (
              <Chip
                key={o.id}
                role="radio"
                label={o.name}
                selected={orgId === o.id}
                onPress={() => {
                  setOrgId(o.id);
                  setEventId(null);
                }}
              />
            ))}
          </View>
        </View>
      ) : null}
      {permissions.has('community.next_door') ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Post to</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Chip
              role="radio"
              label="Campus feed"
              selected={topic === null}
              onPress={() => setTopic(null)}
            />
            <Chip
              role="radio"
              label="Next Door"
              selected={topic !== null}
              onPress={() => setTopic(topic ?? 'discussion')}
            />
          </View>
          {topic ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {NEXT_DOOR_TOPICS.map((t) => (
                <Chip
                  key={t.value}
                  role="radio"
                  label={t.label}
                  selected={topic === t.value}
                  onPress={() => setTopic(t.value)}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      <Input
        label="Post"
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={POST_MAX_LENGTH}
        placeholder="Share an update, announcement or invite"
        style={{ minHeight: 140, textAlignVertical: 'top', paddingTop: spacing.sm }}
        hint={`${body.trim().length}/${POST_MAX_LENGTH}`}
      />
      <PostImage path={null} localUri={imageUri} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label={imageUri ? 'Change photo' : 'Add photo'}
          variant="outline"
          size="md"
          fullWidth={false}
          onPress={() => void choosePhoto()}
        />
        {imageUri ? (
          <Button
            label="Remove photo"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={() => setImageUri(null)}
          />
        ) : null}
      </View>
      {events.length ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Link an event (optional)</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Chip
              role="radio"
              label="None"
              selected={eventId === null}
              onPress={() => setEventId(null)}
            />
            {events.slice(0, 10).map((e) => (
              <Chip
                key={e.id}
                role="radio"
                label={e.title}
                selected={eventId === e.id}
                onPress={() => setEventId(e.id)}
              />
            ))}
          </View>
        </View>
      ) : null}
      <Text variant="caption" color="textMuted">
        {topic
          ? 'Next Door posts are seen by Students, Faculty and Staff at your university (not alumni).'
          : selectedOrg
            ? selectedOrg.kind === 'university'
              ? 'Everyone at your university can see this post in the campus feed, including alumni.'
              : 'Students, Faculty and Staff at your university can see this post (not alumni).'
            : 'Shown in the campus feed and on your profile to members at your university.'}
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Post" loading={saving} onPress={() => void submit()} />
    </Screen>
  );
}
