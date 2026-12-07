import { View } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

export type BadgeTone = 'brand' | 'blue' | 'green' | 'yellow' | 'orange' | 'neutral';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
}

/** Small status / category pill. Accent tones per spec §3. */
export function Badge({ label, tone = 'brand' }: BadgeProps) {
  const { colors, palette, radius, spacing } = useTheme();
  const tones: Record<BadgeTone, { bg: string; fg: string }> = {
    brand: { bg: palette.red[500], fg: palette.neutral[0] },
    blue: { bg: colors.accent.blue, fg: palette.neutral[0] },
    green: { bg: colors.accent.green, fg: palette.neutral[950] },
    yellow: { bg: colors.accent.yellow, fg: palette.neutral[950] },
    orange: { bg: colors.accent.orange, fg: palette.neutral[950] },
    neutral: { bg: colors.surfaceAlt, fg: colors.text },
  };
  const t = tones[tone];
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        backgroundColor: t.bg,
        borderRadius: radius.pill,
        paddingHorizontal: spacing.sm,
        paddingVertical: spacing.xxs,
      }}
    >
      <Text variant="overline" style={{ color: t.fg }}>
        {label}
      </Text>
    </View>
  );
}
