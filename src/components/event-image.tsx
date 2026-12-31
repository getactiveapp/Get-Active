import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View, type DimensionValue } from 'react-native';

import { categoryAccent, categoryIcon, eventImageUrl } from '@/features/events';
import { logger } from '@/lib/logger';
import { accentSplash, useTheme } from '@/theme';
import { cachedImageSource } from '@/lib/signed-url';

export interface EventImageProps {
  path: string | null;
  category: string;
  title: string;
  width?: DimensionValue;
  height: number;
  /** Local file to show before it's uploaded (form preview). */
  localUri?: string | null;
}

/** Event cover from the private event-images bucket, with a category fallback. */
export function EventImage({
  path,
  category,
  title,
  width = '100%',
  height,
  localUri,
}: EventImageProps) {
  const { colors, radius, scheme } = useTheme();
  const splash = accentSplash(categoryAccent(category), scheme);
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);

  useEffect(() => {
    if (!path || localUri) return;
    let cancelled = false;
    eventImageUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((error: unknown) => logger.warn('Event image unavailable', error));
    return () => {
      cancelled = true;
    };
  }, [path, localUri]);

  const uri = localUri ?? (path && loaded?.path === path ? loaded.url : null);
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`${title} cover image`}
      style={{
        width,
        height,
        borderRadius: radius.md,
        overflow: 'hidden',
        backgroundColor: uri ? colors.surfaceAlt : splash.soft,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {uri ? (
        <Image
          source={cachedImageSource(uri)}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          transition={150}
        />
      ) : (
        <Ionicons
          name={categoryIcon(category)}
          size={Math.min(height / 2.5, 40)}
          color={splash.onSoft}
        />
      )}
    </View>
  );
}
