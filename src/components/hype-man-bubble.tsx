import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable } from 'react-native';

import { useTheme } from '@/theme';

/** Small floating HYPE MAN chat bubble, bottom-right above the tab bar. */
export function HypeManBubble() {
  const { colors, palette, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open HYPE MAN, your campus assistant"
      onPress={() => router.push('/hype-man')}
      hitSlop={8}
      style={({ pressed }) => ({
        position: 'absolute',
        right: spacing.lg,
        bottom: spacing.lg,
        width: 56,
        height: 56,
        borderRadius: 28,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.primaryPressed : colors.primary,
        shadowColor: palette.neutral[950],
        shadowOpacity: 0.25,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      })}
    >
      <Ionicons name="chatbubble-ellipses" size={26} color={palette.neutral[0]} />
    </Pressable>
  );
}
