import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { logger } from '@/lib/logger';
import { useResponsive, useTheme } from '@/theme';
import type { Notification } from '@/types/database';

import { markRead } from './api';
import { useNotifications } from './notifications-provider';
import { notificationHref } from './routes';

export interface NotificationBannerViewProps {
  notification: Notification;
  onPress: () => void;
  onDismiss: () => void;
}

/**
 * Animated top-of-screen foreground notification banner styled in Get Active
 * red, black, and white for light and dark mode.
 */
export function NotificationBannerView({
  notification,
  onPress,
  onDismiss,
}: NotificationBannerViewProps) {
  const { colors, spacing, radius, scheme } = useTheme();
  const { isWide } = useResponsive();
  const insets = useSafeAreaInsets();
  const [slide] = useState(() => new Animated.Value(-24));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    slide.setValue(-24);
    opacity.setValue(0);
    Animated.parallel([
      Animated.timing(slide, { toValue: 0, duration: 220, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
  }, [notification.id, slide, opacity]);

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        {
          top: insets.top + spacing.sm,
          left: spacing.md,
          right: spacing.md,
          opacity,
          transform: [{ translateY: slide }],
        },
      ]}
    >
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.surface,
            borderColor: scheme === 'dark' ? colors.border : colors.text,
            borderRadius: radius.md,
            shadowColor: '#000000',
            ...(isWide ? { width: '100%', maxWidth: 520, alignSelf: 'center' } : {}),
          },
        ]}
      >
        <View style={[styles.accent, { backgroundColor: colors.primary }]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Notification: ${notification.title}. ${notification.body}`}
          onPress={onPress}
          style={({ pressed }) => [
            styles.content,
            {
              paddingVertical: spacing.sm + 2,
              paddingLeft: spacing.md,
              paddingRight: spacing.xs,
              gap: spacing.sm,
              backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
            },
          ]}
        >
          <View
            style={[
              styles.iconBadge,
              { backgroundColor: colors.brandSoft, borderRadius: radius.sm },
            ]}
          >
            <Ionicons name="notifications" size={18} color={colors.brand} />
          </View>
          <View style={styles.textWrap}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {notification.title}
            </Text>
            {notification.body ? (
              <Text variant="caption" color="textMuted" numberOfLines={2}>
                {notification.body}
              </Text>
            ) : null}
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss notification"
          hitSlop={10}
          onPress={onDismiss}
          style={styles.closeButton}
        >
          <Ionicons name="close" size={18} color={colors.textMuted} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

/** Mounted once in the root layout to show live foreground notification banners. */
export function NotificationBanner() {
  const { banner, dismissBanner, refresh } = useNotifications();
  if (!banner) return null;

  function handlePress() {
    if (!banner) return;
    dismissBanner();
    markRead(banner.id)
      .then(() => refresh())
      .catch((error: unknown) => logger.warn('Marking banner notification read failed', error));
    const href = notificationHref(banner.data);
    router.push(href ?? '/notifications');
  }

  return (
    <NotificationBannerView notification={banner} onPress={handlePress} onDismiss={dismissBanner} />
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    zIndex: 1000,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
    borderWidth: 1,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 8,
  },
  accent: {
    width: 4,
  },
  content: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBadge: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  closeButton: {
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
