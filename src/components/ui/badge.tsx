import { View } from 'react-native';

import { accentSplash, useTheme, type AccentName } from '@/theme';

import { Text } from './text';

export type BadgeTone = 'brand' | 'dark' | 'blue' | 'green' | 'yellow' | 'orange' | 'neutral';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  /** Tinted secondary-accent pill (category chips, tags). Overrides `tone`. */
  accent?: AccentName;
}

/** Small status / category pill. Accent tones per spec §3. */
export function Badge({ label, tone = 'brand', accent }: BadgeProps) {
  const { colors, palette, radius, scheme, spacing } = useTheme();
  const light = scheme === 'light';
  // Light mode uses the deeper shades so white label text keeps AA contrast.
  const tones: Record<BadgeTone, { bg: string; fg: string }> = {
    brand: { bg: light ? palette.red[600] : palette.red[500], fg: palette.neutral[0] },
    dark: light
      ? { bg: palette.neutral[950], fg: palette.neutral[0] }
      : { bg: palette.neutral[100], fg: palette.neutral[950] },
    blue: { bg: light ? palette.blue[600] : colors.accent.blue, fg: palette.neutral[0] },
    green: light
      ? { bg: palette.green[700], fg: palette.neutral[0] }
      : { bg: colors.accent.green, fg: palette.neutral[950] },
    yellow: { bg: colors.accent.yellow, fg: palette.neutral[950] },
    orange: light
      ? { bg: palette.orange[700], fg: palette.neutral[0] }
      : { bg: colors.accent.orange, fg: palette.neutral[950] },
    neutral: { bg: colors.surfaceAlt, fg: colors.text },
  };
  const splash = accent ? accentSplash(accent, scheme) : null;
  const t = splash ? { bg: splash.soft, fg: splash.onSoft } : tones[tone];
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
