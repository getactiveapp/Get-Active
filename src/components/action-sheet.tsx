import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { useResponsive, useTheme } from '@/theme';

export interface SheetAction {
  text: string;
  destructive?: boolean;
  onPress: () => void;
}

export interface ActionSheetProps {
  visible: boolean;
  title: string;
  actions: SheetAction[];
  onClose: () => void;
}

/**
 * Bottom sheet listing actions. Used instead of Alert.alert for menus because Android alerts
 * show at most three buttons.
 */
export function ActionSheet({ visible, title, actions, onClose }: ActionSheetProps) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  const { isWide, sheetMaxWidth } = useResponsive();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close menu"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: colors.overlay }}
      />
      <View
        accessibilityViewIsModal
        style={{
          backgroundColor: colors.background,
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          ...(isWide ? { width: '100%', maxWidth: sheetMaxWidth, alignSelf: 'center' } : {}),
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.lg,
          paddingBottom: spacing.md + insets.bottom,
          gap: spacing.xs,
        }}
      >
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
        {actions.map((a) => (
          <Pressable
            key={a.text}
            accessibilityRole="button"
            accessibilityLabel={a.text}
            onPress={() => {
              onClose();
              a.onPress();
            }}
            style={({ pressed }) => ({
              minHeight: minTouchTarget,
              justifyContent: 'center',
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text variant="bodyStrong" style={a.destructive ? { color: colors.danger } : undefined}>
              {a.text}
            </Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={onClose}
          style={{ minHeight: minTouchTarget, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text variant="bodyStrong" color="textMuted">
            Cancel
          </Text>
        </Pressable>
      </View>
    </Modal>
  );
}
