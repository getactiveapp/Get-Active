import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';

import { useTheme } from '@/theme';

export interface CardProps extends ViewProps {
  /** Makes the whole card a button. */
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Optional accent stripe (category / status color). */
  accentColor?: string;
}

export function Card({
  onPress,
  accentColor,
  style,
  children,
  accessibilityLabel,
  ...rest
}: CardProps) {
  const { colors, radius, spacing } = useTheme();
  const base = [
    styles.card,
    {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.lg,
      padding: spacing.lg,
      borderLeftWidth: accentColor ? 4 : StyleSheet.hairlineWidth,
      borderLeftColor: accentColor ?? colors.border,
    },
    style,
  ];

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}
        {...rest}
      >
        {children}
      </Pressable>
    );
  }
  return (
    <View style={base} accessibilityLabel={accessibilityLabel} {...rest}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth },
});
