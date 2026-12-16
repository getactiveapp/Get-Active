import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { postImageUrl } from '@/features/posts';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import { cachedImageSource } from '@/lib/signed-url';

/** Post photo from the private post-images bucket. Renders nothing until it loads. */
export function PostImage({ path, localUri }: { path: string | null; localUri?: string | null }) {
  const { colors, radius } = useTheme();
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    postImageUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((error: unknown) => logger.warn('Post image unavailable', error));
    return () => {
      cancelled = true;
    };
  }, [path]);
  const url = localUri ?? (path && loaded?.path === path ? loaded.url : null);
  if (!path && !localUri) return null;
  return (
    <View
      style={{
        width: '100%',
        aspectRatio: 4 / 3,
        borderRadius: radius.md,
        overflow: 'hidden',
        backgroundColor: colors.surfaceAlt,
      }}
    >
      {url ? (
        <Image
          source={cachedImageSource(url)}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          accessibilityLabel="Post photo"
          transition={150}
        />
      ) : null}
    </View>
  );
}
