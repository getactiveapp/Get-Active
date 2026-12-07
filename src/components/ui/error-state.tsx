import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { Button } from './button';
import type { StateAction } from './empty-state';
import { Text } from './text';

export interface ErrorStateProps {
  title?: string;
  /** User-facing, plain-language explanation. Never pass raw technical errors here. */
  message: string;
  retry?: StateAction;
}

export function ErrorState({ title = 'Something went wrong', message, retry }: ErrorStateProps) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      style={[styles.container, { gap: spacing.md, padding: spacing.xl }]}
      accessibilityRole="alert"
    >
      <View
        style={[
          styles.badge,
          {
            backgroundColor: colors.surfaceAlt,
            borderRadius: radius.pill,
            marginBottom: spacing.sm,
          },
        ]}
      >
        <Ionicons name="alert-circle-outline" size={32} color={colors.danger} />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      <Text color="textMuted" align="center">
        {message}
      </Text>
      {retry ? (
        <View style={{ marginTop: spacing.sm, alignSelf: 'stretch' }}>
          <Button label={retry.label} onPress={retry.onPress} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  badge: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
});
