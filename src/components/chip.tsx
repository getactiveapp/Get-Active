import { Pressable } from 'react-native';

import { Text } from '@/components/ui';
import { useTheme } from '@/theme';

export interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Radio for single-choice filters, checkbox for multi-select. */
  role?: 'radio' | 'checkbox';
  disabled?: boolean;
}

export function Chip({ label, selected, onPress, role = 'checkbox', disabled = false }: ChipProps) {
  const { colors, radius, spacing, palette } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked: selected, selected, disabled }}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      // 40 pt tall chips get a 48 pt touch area (Android 48 dp / iOS 44 pt guidance).
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => ({
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        minHeight: 40,
        justifyContent: 'center',
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.primary : pressed ? colors.surfaceAlt : colors.surface,
        opacity: disabled ? 0.6 : 1,
      })}
    >
      <Text variant="bodyStrong" style={selected ? { color: palette.neutral[0] } : undefined}>
        {label}
      </Text>
    </Pressable>
  );
}
