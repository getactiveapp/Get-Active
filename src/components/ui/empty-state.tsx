import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';

import { accentSplash, useTheme, type AccentName } from '@/theme';

import { Button } from './button';
import { Text } from './text';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface StateAction {
  label: string;
  onPress: () => void;
}

export interface EmptyStateProps {
  title: string;
  message?: string;
  icon?: IconName;
  /** Accent color for the icon badge; defaults to brand primary. */
  iconColor?: string;
  /** Secondary accent splash for the icon and its circle (overrides `iconColor`). */
  accent?: AccentName;
  action?: StateAction;
}

export function EmptyState({
  title,
  message,
  icon = 'sparkles-outline',
  iconColor,
  accent,
  action,
}: EmptyStateProps) {
  const { colors, spacing, radius, scheme } = useTheme();
  const splash = accent ? accentSplash(accent, scheme) : null;
  const tint = splash ? splash.onSoft : (iconColor ?? colors.primary);
  return (
    <View style={[styles.container, { gap: spacing.md, padding: spacing.xl }]} accessible>
      <View
        style={[
          styles.badge,
          {
            backgroundColor: splash ? splash.soft : colors.surfaceAlt,
            borderRadius: radius.pill,
            marginBottom: spacing.sm,
          },
        ]}
      >
        <Ionicons name={icon} size={32} color={tint} />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      {message ? (
        <Text color="textMuted" align="center">
          {message}
        </Text>
      ) : null}
      {action ? (
        <View style={{ marginTop: spacing.sm, alignSelf: 'stretch' }}>
          <Button label={action.label} onPress={action.onPress} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  badge: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
});
