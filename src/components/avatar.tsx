import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Text } from '@/components/ui';
import { avatarUrl } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import { cachedImageSource } from '@/lib/signed-url';

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '');
  return letters.toUpperCase() || '?';
}

export interface AvatarProps {
  path: string | null;
  name: string;
  size?: number;
}

/** Profile photo from the private avatars bucket, with an initials fallback. */
export function Avatar({ path, name, size = 48 }: AvatarProps) {
  const { colors, palette } = useTheme();
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    avatarUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((error: unknown) => logger.warn('Profile photo unavailable', error));
    return () => {
      cancelled = true;
    };
  }, [path]);

  const url = path && loaded?.path === path ? loaded.url : null;
  const shape = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`${name}’s profile photo`}
      style={[
        shape,
        {
          backgroundColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        },
      ]}
    >
      {url ? (
        <Image source={cachedImageSource(url)} style={shape} contentFit="cover" transition={150} />
      ) : (
        <Text variant="bodyStrong" style={{ color: palette.neutral[0], fontSize: size * 0.38 }}>
          {initials(name)}
        </Text>
      )}
    </View>
  );
}
