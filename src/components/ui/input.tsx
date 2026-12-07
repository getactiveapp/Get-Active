import { useState, type ComponentRef, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

export interface InputProps extends TextInputProps {
  label: string;
  /** Validation message; shows the field in an error state. */
  error?: string;
  hint?: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}

export function Input({
  label,
  error,
  hint,
  style,
  onFocus,
  onBlur,
  editable = true,
  ref,
  ...rest
}: InputProps) {
  const { colors, radius, spacing, typography, minTouchTarget } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.primary : colors.border;

  return (
    <View style={{ gap: spacing.xs }}>
      <Text variant="label">{label}</Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        editable={editable}
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          typography.body,
          styles.input,
          {
            minHeight: minTouchTarget,
            borderRadius: radius.md,
            borderColor,
            paddingHorizontal: spacing.md,
            color: colors.text,
            backgroundColor: colors.surface,
            opacity: editable ? 1 : 0.6,
          },
          style,
        ]}
        {...rest}
      />
      {error ? (
        <Text variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" color="textMuted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1.5 },
});
