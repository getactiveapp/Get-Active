import Ionicons from '@expo/vector-icons/Ionicons';
import { Children, Fragment, type ComponentProps, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { Text } from './text';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface ListGroupProps {
  title?: string;
  children: ReactNode;
}

/** Grouped card container that separates compact list rows with hairline dividers. */
export function ListGroup({ title, children }: ListGroupProps) {
  const { colors, radius, spacing } = useTheme();
  const items = Children.toArray(children).filter(Boolean);
  if (items.length === 0) return null;

  return (
    <View style={{ gap: spacing.xs }}>
      {title ? (
        <Text variant="label" color="textMuted" style={{ paddingHorizontal: spacing.xs }}>
          {title}
        </Text>
      ) : null}
      <View
        style={[
          styles.group,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderRadius: radius.lg,
          },
        ]}
      >
        {items.map((child, index) => (
          <Fragment key={index}>
            {index > 0 ? (
              <View
                style={{
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: colors.border,
                  marginLeft: spacing.lg,
                }}
              />
            ) : null}
            {child}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

export interface ListRowProps {
  label: string;
  icon: IconName;
  subtitle?: string;
  onPress: () => void;
  tone?: 'default' | 'brand';
  testID?: string;
}

/** Compact navigation/settings row with leading icon, label, and trailing chevron. */
export function ListRow({
  label,
  icon,
  subtitle,
  onPress,
  tone = 'default',
  testID,
}: ListRowProps) {
  const { colors, spacing, minTouchTarget } = useTheme();
  const iconColor = tone === 'brand' ? colors.brand : colors.textSecondary;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${label}, ${subtitle}` : label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: minTouchTarget + 4,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.sm,
          gap: spacing.md,
          backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
        },
      ]}
    >
      <Ionicons name={icon} size={20} color={iconColor} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" color={tone === 'brand' ? 'brand' : 'text'}>
          {label}
        </Text>
        {subtitle ? (
          <Text variant="caption" color="textMuted">
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
