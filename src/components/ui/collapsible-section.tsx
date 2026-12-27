import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

export interface CollapsibleSectionProps {
  title: string;
  subtitle?: string;
  defaultExpanded?: boolean;
  /** Forces the section open while true (e.g. validation error on a nested field). */
  forceExpanded?: boolean;
  testID?: string;
  children: ReactNode;
}

/** Disclosure accordion for hiding optional / advanced fields until needed. */
export function CollapsibleSection({
  title,
  subtitle,
  defaultExpanded = false,
  forceExpanded = false,
  testID,
  children,
}: CollapsibleSectionProps) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const isExpanded = expanded || forceExpanded;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: radius.lg,
        },
      ]}
    >
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded: isExpanded }}
        accessibilityLabel={title}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [
          styles.header,
          {
            minHeight: minTouchTarget + 4,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.sm,
            gap: spacing.sm,
            backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
          },
        ]}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">{title}</Text>
          {subtitle ? (
            <Text variant="caption" color="textMuted">
              {subtitle}
            </Text>
          ) : null}
        </View>
        <Ionicons
          name={isExpanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.textMuted}
        />
      </Pressable>
      {isExpanded ? (
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            padding: spacing.lg,
            gap: spacing.md,
          }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
