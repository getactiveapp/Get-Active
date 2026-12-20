import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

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
import { useCampus } from '@/features/events';
import {
  POST_MAX_LENGTH,
  getPost,
  removePostEventLink,
  removePostImage,
  submitPostForScreening,
  updatePostBody,
  uploadPostImage,
  validatePostBody,
  type PostWithContext,
} from '@/features/posts';
import { PhotoPermissionError, pickPhoto } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

function EditForm({ post }: { post: PostWithContext }) {
  const { spacing } = useTheme();
  const [body, setBody] = useState(post.body);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [unlinkEvent, setUnlinkEvent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function choosePhoto() {
    setError(null);
    try {
      const uri = await pickPhoto('library', [4, 3]);
      if (uri) {
        setImageUri(uri);
        setRemoveImage(false);
      }
    } catch (e) {
      logger.warn('Choosing a post photo failed', e);
      setError(e instanceof PhotoPermissionError ? e.message : 'We couldn’t open your photos.');
    }
  }

  async function save() {
    const invalid = validatePostBody(body);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (body.trim() !== post.body) await updatePostBody(post.id, body);
      if (unlinkEvent && post.event_id) await removePostEventLink(post.id);
      if (imageUri) await uploadPostImage(post, imageUri);
      else if (removeImage) await removePostImage(post);
      const contentChanged =
        body.trim() !== post.body || Boolean(imageUri) || (removeImage && Boolean(post.image_path));
      if (contentChanged || post.moderation_status !== 'published') {
        // Edited text or photos go back through the pre-publish safety check.
        let outcome: { status: string; message: string | null } | null = null;
        try {
          outcome = await submitPostForScreening(post.id);
        } catch (checkError) {
          logger.warn('Post safety check failed', checkError);
        }
        if (!outcome) {
          Alert.alert(
            'Changes saved, not published yet',
            'We couldn’t finish the safety check, so your post isn’t visible to others yet. Open it and tap “Run safety check” to try again.',
          );
        } else if (outcome.status === 'pending_review') {
          Alert.alert(
            'Post sent for review',
            'A University Admin will take a quick look at your post before it goes live. Only you can see it for now.',
          );
        } else if (outcome.status === 'rejected') {
          Alert.alert(
            'Post not published',
            outcome.message ??
              'Your post wasn’t published because it may not follow the community rules. Edit it and try again.',
          );
        }
      }
      router.back();
    } catch (e) {
      logger.warn('Saving post failed', e);
      setError(authErrorMessage(e));
      setSaving(false);
    }
  }

  const showImage = imageUri ?? (removeImage ? null : post.image_path);
  return (
    <>
      <Input
        label="Post"
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={POST_MAX_LENGTH}
        style={{ minHeight: 140, textAlignVertical: 'top', paddingTop: spacing.sm }}
      />
      <PostImage path={removeImage || imageUri ? null : post.image_path} localUri={imageUri} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label={showImage ? 'Change photo' : 'Add photo'}
          variant="outline"
          size="md"
          fullWidth={false}
          onPress={() => void choosePhoto()}
        />
        {showImage ? (
          <Button
            label="Remove photo"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={() => {
              setImageUri(null);
              setRemoveImage(Boolean(post.image_path));
            }}
          />
        ) : null}
      </View>
      {post.event && !unlinkEvent ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Linked event</Text>
          <Text>{post.event.title}</Text>
          <Button
            label="Remove event link"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={() => setUnlinkEvent(true)}
          />
        </View>
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Save" loading={saving} onPress={() => void save()} />
    </>
  );
}

export default function EditPostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const post = useQuery(
    id ? `post:${id}` : null,
    () => getPost(id ?? ''),
    'We couldn’t load this post.',
  );
  if (campus.loading || post.status === 'idle' || post.status === 'loading')
    return <LoadingState />;
  if (post.status === 'error') {
    return (
      <ErrorState message={post.message} retry={{ label: 'Try again', onPress: post.reload }} />
    );
  }
  if (!post.data || post.data.author_id !== campus.profile?.id) {
    return (
      <EmptyState
        icon="create-outline"
        title="You can’t edit this post"
        message="Only the author can edit a post."
      />
    );
  }
  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <EditForm post={post.data} />
    </Screen>
  );
}
