import { Pressable } from 'react-native';

import { Text } from '@/components/ui';
import { useTheme } from '@/theme';

export interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Radio for single-choice filters, checkbox for multi-select. */
  role?: 'radio' | 'checkbox';
}

export function Chip({ label, selected, onPress, role = 'checkbox' }: ChipProps) {
  const { colors, radius, spacing, palette } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        minHeight: 40,
        justifyContent: 'center',
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.primary : pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Text variant="bodyStrong" style={selected ? { color: palette.neutral[0] } : undefined}>
        {label}
      </Text>
    </Pressable>
  );
}
