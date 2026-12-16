import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View, type DimensionValue } from 'react-native';

import { yardPhotoUrl } from '@/features/yard';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import { cachedImageSource } from '@/lib/signed-url';

/** A listing photo from the private yard-photos bucket (signed URL), or a placeholder icon. */
export function YardPhoto({
  path,
  localUri,
  width = '100%',
  aspectRatio = 4 / 3,
  icon = 'pricetag-outline',
  label = 'Listing photo',
}: {
  path: string | null;
  localUri?: string | null;
  width?: DimensionValue;
  aspectRatio?: number;
  icon?: 'pricetag-outline' | 'construct-outline';
  label?: string;
}) {
  const { colors, radius } = useTheme();
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    yardPhotoUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((error: unknown) => logger.warn('Yard photo unavailable', error));
    return () => {
      cancelled = true;
    };
  }, [path]);
  const url = localUri ?? (path && loaded?.path === path ? loaded.url : null);
  return (
    <View
      style={{
        width,
        aspectRatio,
        borderRadius: radius.md,
        overflow: 'hidden',
        backgroundColor: colors.surfaceAlt,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {url ? (
        <Image
          source={cachedImageSource(url)}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          accessibilityLabel={label}
          transition={150}
        />
      ) : !path && !localUri ? (
        <Ionicons name={icon} size={28} color={colors.textMuted} accessibilityLabel="No photo" />
      ) : null}
    </View>
  );
}
