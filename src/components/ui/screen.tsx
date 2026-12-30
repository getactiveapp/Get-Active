import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';

import { useResponsive, useTheme, type ContentWidth } from '@/theme';

export interface ScreenProps {
  children: ReactNode;
  /** Wrap content in a ScrollView (default true). */
  scroll?: boolean;
  /** Apply horizontal padding (default true). */
  padded?: boolean;
  edges?: Edge[];
  contentStyle?: ViewStyle;
  /** Pull-to-refresh support for scrollable screens. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Avoid the software keyboard (forms). */
  keyboardAware?: boolean;
  /**
   * Fixed content above the scrolling area (e.g. a title and search field).
   * It stays put while the rest scrolls, so nothing slides under the status bar.
   */
  header?: ReactNode;
  /**
   * Tab screens sit above the tab bar, which already clears the system
   * navigation bar. Everywhere else the content is padded past it.
   */
  inTabBar?: boolean;
  /** Floating content (e.g. a chat bubble) drawn over the screen. */
  overlay?: ReactNode;
  /**
   * Maximum centered content width on tablets and laptops (default 'default' = 760pt).
   * Use 'narrow' (600pt) for forms/auth, 'wide' (1120pt) for multi-column discovery screens,
   * or 'full' for edge-to-edge layouts.
   */
  maxWidth?: ContentWidth;
}

export function Screen({
  children,
  scroll = true,
  padded = true,
  edges = ['top', 'left', 'right'],
  contentStyle,
  refreshing,
  onRefresh,
  keyboardAware = false,
  header,
  inTabBar = false,
  overlay,
  maxWidth = 'default',
}: ScreenProps) {
  const { colors, spacing, scheme } = useTheme();
  const { horizontalPadding, maxContentWidth } = useResponsive();
  const insets = useSafeAreaInsets();
  // Android draws edge-to-edge: without this, the last items (e.g. "Save draft")
  // end up behind the system navigation bar.
  const bottomInset = inTabBar || edges.includes('bottom') ? 0 : insets.bottom;
  const cap = maxContentWidth(maxWidth);
  const frameStyle: ViewStyle =
    cap !== undefined ? { width: '100%', maxWidth: cap, alignSelf: 'center' } : { width: '100%' };
  const padX = padded ? horizontalPadding : 0;

  const inner: ViewStyle = {
    paddingHorizontal: padX,
    paddingTop: header ? spacing.sm : spacing.lg,
    paddingBottom: spacing.lg + bottomInset,
    gap: spacing.lg,
  };
  const headerStyle: ViewStyle = {
    paddingHorizontal: padX,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    gap: spacing.md,
    backgroundColor: colors.background,
  };

  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[inner, frameStyle, styles.grow, contentStyle]}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing ?? false}
            onRefresh={onRefresh}
            tintColor={colors.brand}
            colors={[colors.brand]}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[inner, frameStyle, styles.flex, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView edges={edges} style={[styles.flex, { backgroundColor: colors.background }]}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {header ? (
        <View style={{ backgroundColor: colors.background }}>
          <View style={[headerStyle, frameStyle]}>{header}</View>
        </View>
      ) : null}
      {keyboardAware ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
      {overlay}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grow: { flexGrow: 1 },
});
