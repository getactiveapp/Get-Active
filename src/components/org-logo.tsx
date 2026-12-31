import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { initials } from '@/components/avatar';
import { Text } from '@/components/ui';
import { organizationLogoUrl } from '@/features/organizations';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import { cachedImageSource } from '@/lib/signed-url';

export interface OrgLogoProps {
  path: string | null;
  name: string;
  size?: number;
  /** Local file to show before it's uploaded (form preview). */
  localUri?: string | null;
}

/** Organization logo from the private organization-logos bucket, with an initials tile. */
export function OrgLogo({ path, name, size = 48, localUri }: OrgLogoProps) {
  const { palette, radius } = useTheme();
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    organizationLogoUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((error: unknown) => logger.warn('Organization logo unavailable', error));
    return () => {
      cancelled = true;
    };
  }, [path]);

  const url = localUri ?? (path && loaded?.path === path ? loaded.url : null);
  const shape = { width: size, height: size, borderRadius: Math.min(radius.md, size / 4) };
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`${name} logo`}
      style={[
        shape,
        {
          backgroundColor: palette.neutral[950],
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        },
      ]}
    >
      {url ? (
        <Image source={cachedImageSource(url)} style={shape} contentFit="cover" transition={150} />
      ) : (
        <Text variant="bodyStrong" style={{ color: palette.red[500], fontSize: size * 0.36 }}>
          {initials(name)}
        </Text>
      )}
    </View>
  );
}
