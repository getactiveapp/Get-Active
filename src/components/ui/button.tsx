import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
}

export function Button({
  label,
  variant = 'primary',
  size = 'lg',
  loading = false,
  disabled,
  fullWidth = true,
  leftIcon,
  accessibilityHint,
  ...rest
}: ButtonProps) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  const isDisabled = disabled === true || loading;

  const palette: Record<
    ButtonVariant,
    { bg: string; pressed: string; fg: string; border?: string }
  > = {
    primary: { bg: colors.primary, pressed: colors.primaryPressed, fg: colors.onPrimary },
    secondary: { bg: colors.secondary, pressed: colors.secondaryPressed, fg: colors.onSecondary },
    outline: {
      bg: 'transparent',
      pressed: colors.surfaceAlt,
      fg: colors.text,
      border: colors.border,
    },
    ghost: { bg: 'transparent', pressed: colors.surfaceAlt, fg: colors.primary },
    danger: {
      bg: 'transparent',
      pressed: colors.brandSoft,
      fg: colors.danger,
      border: colors.danger,
    },
  };
  const c = palette[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: size === 'lg' ? minTouchTarget + 4 : minTouchTarget,
          // Inline text links (ghost, not full width) line up with the text around them.
          paddingHorizontal:
            variant === 'ghost' && !fullWidth ? 0 : size === 'lg' ? spacing.xl : spacing.lg,
          borderRadius: radius.md,
          backgroundColor: pressed ? c.pressed : c.bg,
          borderColor: c.border ?? 'transparent',
          borderWidth: c.border ? StyleSheet.hairlineWidth * 2 : 0,
          opacity: isDisabled ? 0.5 : 1,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
        },
      ]}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={c.fg} />
      ) : (
        <View style={[styles.content, { gap: spacing.sm }]}>
          {leftIcon}
          <Text variant="bodyStrong" style={{ color: c.fg }} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
  content: { flexDirection: 'row', alignItems: 'center' },
});
