import { View } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

export type NoticeTone = 'error' | 'success' | 'info' | 'brand';

export interface NoticeProps {
  tone?: NoticeTone;
  title?: string;
  message: string;
}

/** Inline banner for form results. Errors are announced to screen readers. */
export function Notice({ tone = 'info', title, message }: NoticeProps) {
  const { colors, radius, spacing } = useTheme();
  // 'brand' is the red/black/white identity (The Yard uses it instead of the blue info tone).
  const accent =
    tone === 'error'
      ? colors.danger
      : tone === 'success'
        ? colors.success
        : tone === 'brand'
          ? colors.brand
          : colors.info;
  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={{
        borderLeftWidth: 4,
        borderLeftColor: accent,
        backgroundColor: colors.surface,
        borderRadius: radius.md,
        padding: spacing.md,
        gap: spacing.xs,
      }}
    >
      {title ? <Text variant="bodyStrong">{title}</Text> : null}
      <Text color={tone === 'error' ? 'danger' : 'text'}>{message}</Text>
    </View>
  );
}
