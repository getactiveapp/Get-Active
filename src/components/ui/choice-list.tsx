import { Pressable, View } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

export interface Choice<T extends string> {
  value: T;
  label: string;
  description?: string;
}

export interface ChoiceListProps<T extends string> {
  label: string;
  choices: readonly Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string;
}

/** Single-select list of large, accessible options (radio semantics). */
export function ChoiceList<T extends string>({
  label,
  choices,
  value,
  onChange,
  error,
}: ChoiceListProps<T>) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  return (
    <View style={{ gap: spacing.sm }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text variant="label">{label}</Text>
      {choices.map((choice) => {
        const selected = choice.value === value;
        return (
          <Pressable
            key={choice.value}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={choice.label}
            accessibilityHint={choice.description}
            onPress={() => onChange(choice.value)}
            style={({ pressed }) => ({
              minHeight: minTouchTarget,
              borderWidth: 1.5,
              borderColor: selected ? colors.primary : colors.border,
              backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
              borderRadius: radius.md,
              padding: spacing.md,
              gap: spacing.xs,
            })}
          >
            <Text variant="bodyStrong">{choice.label}</Text>
            {choice.description ? (
              <Text variant="caption" color="textMuted">
                {choice.description}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
      {error ? (
        <Text variant="caption" color="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
