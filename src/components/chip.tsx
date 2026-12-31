import { Pressable } from 'react-native';

import { Text } from '@/components/ui';
import { accentSplash, useTheme, type AccentName } from '@/theme';

export interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Radio for single-choice filters, checkbox for multi-select. */
  role?: 'radio' | 'checkbox';
  disabled?: boolean;
  /** Unselected chips show this secondary accent splash (interest tags). */
  accent?: AccentName;
}

export function Chip({
  label,
  selected,
  onPress,
  role = 'checkbox',
  disabled = false,
  accent,
}: ChipProps) {
  const { colors, radius, spacing, scheme } = useTheme();
  // Accent chips keep their category splash when selected; the thicker border marks selection.
  const splash = accent ? accentSplash(accent, scheme) : null;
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
        borderWidth: splash && selected ? 2.5 : 1.5,
        borderColor: splash ? splash.solid : selected ? colors.brand : colors.border,
        backgroundColor: splash
          ? splash.soft
          : selected
            ? colors.brandSoft
            : pressed
              ? colors.surfaceAlt
              : colors.surface,
        opacity: disabled ? 0.6 : 1,
      })}
    >
      <Text
        variant="bodyStrong"
        style={splash ? { color: splash.onSoft } : selected ? { color: colors.brand } : undefined}
      >
        {label}
      </Text>
    </Pressable>
  );
}
