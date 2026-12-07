import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Button, Notice } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  PhotoPermissionError,
  pickPhoto,
  removeProfilePhoto,
  uploadProfilePhoto,
} from '@/features/profile';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import type { Profile } from '@/types/database';

export function ProfilePhotoEditor({
  profile,
  onChanged,
}: {
  profile: Profile;
  onChanged: () => void;
}) {
  const { spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (e) {
      logger.warn('Profile photo change failed', e);
      setError(e instanceof PhotoPermissionError ? e.message : authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function choose(source: 'library' | 'camera') {
    await run(async () => {
      const uri = await pickPhoto(source);
      if (uri) await uploadProfilePhoto(profile, uri);
    });
  }

  const options = [
    { text: 'Choose from library', onPress: () => void choose('library') },
    { text: 'Take photo', onPress: () => void choose('camera') },
    ...(profile.avatar_path
      ? [
          {
            text: 'Remove photo',
            style: 'destructive' as const,
            onPress: () => void run(() => removeProfilePhoto(profile)),
          },
        ]
      : []),
    { text: 'Cancel', style: 'cancel' as const },
  ];

  return (
    <View style={{ alignItems: 'center', gap: spacing.sm }}>
      <Avatar path={profile.avatar_path} name={profile.display_name} size={96} />
      <Button
        label={profile.avatar_path ? 'Change photo' : 'Add photo'}
        variant="ghost"
        size="md"
        fullWidth={false}
        loading={busy}
        onPress={() =>
          Alert.alert('Profile photo', 'Members at your university can see it.', options)
        }
      />
      {error ? <Notice tone="error" message={error} /> : null}
    </View>
  );
}
