import Ionicons from '@expo/vector-icons/Ionicons';
import { Switch, View } from 'react-native';

import { Text } from '@/components/ui';
import { useTheme } from '@/theme';

export interface ToggleProps {
  label: string;
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  /** Always on and can't be changed: shown as a clear "On" pill, not a grayed-out switch. */
  locked?: boolean;
  accessibilityHint?: string;
}

/** Brand-red switch (white thumb on red when on) used across settings and forms. */
export function Toggle({
  label,
  value,
  onValueChange,
  disabled = false,
  locked = false,
  accessibilityHint,
}: ToggleProps) {
  const { colors, palette, radius, spacing, minTouchTarget } = useTheme();
  if (locked) {
    return (
      <View
        accessible
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityHint={accessibilityHint ?? 'Always on'}
        accessibilityState={{ checked: true, disabled: true }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.xxs,
          paddingHorizontal: spacing.sm,
          paddingVertical: spacing.xxs,
          borderRadius: radius.lg,
          backgroundColor: colors.primary,
        }}
      >
        <Ionicons name="lock-closed" size={12} color={palette.neutral[0]} />
        <Text variant="caption" style={{ color: palette.neutral[0], fontWeight: '700' }}>
          On
        </Text>
      </View>
    );
  }
  return (
    <Switch
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      value={value}
      disabled={disabled}
      onValueChange={onValueChange}
      trackColor={{ true: colors.primary, false: colors.border }}
      thumbColor={palette.neutral[0]}
      ios_backgroundColor={colors.border}
      // Android's native switch is ~27dp tall; keep the touch target at least 48dp (Phase 14).
      style={{ minHeight: minTouchTarget, minWidth: minTouchTarget }}
    />
  );
}
