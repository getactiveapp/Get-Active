import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip } from '@/components/chip';
import { Button, LoadingState, Notice, Text } from '@/components/ui';
import { useTheme } from '@/theme';
import type { Interest } from '@/types/database';

export interface InterestFilterSheetProps {
  visible: boolean;
  /** The member's own interests (null while loading). */
  interests: Interest[] | null;
  error: string | null;
  selected: string[];
  onChange: (keys: string[]) => void;
  onClose: () => void;
  onEditInterests: () => void;
}

/** Bottom sheet on the Events tab: filter events by your interests, or edit them. */
export function InterestFilterSheet({
  visible,
  interests,
  error,
  selected,
  onChange,
  onClose,
  onEditInterests,
}: InterestFilterSheetProps) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const toggle = (key: string) =>
    onChange(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close filters"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: colors.overlay }}
      />
      <View
        accessibilityViewIsModal
        style={{
          backgroundColor: colors.background,
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          padding: spacing.lg,
          paddingBottom: spacing.lg + insets.bottom,
          gap: spacing.md,
          maxHeight: '75%',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text variant="heading" style={{ flex: 1 }} accessibilityRole="header">
            Filter events
          </Text>
          {selected.length ? (
            <Button
              label="Clear"
              variant="ghost"
              size="md"
              fullWidth={false}
              onPress={() => onChange([])}
            />
          ) : null}
        </View>
        <Text variant="label">Your interests</Text>
        <Text variant="caption" color="textMuted">
          Show events tagged with any interest you pick.
        </Text>
        <ScrollView contentContainerStyle={{ gap: spacing.md }}>
          {error ? <Notice tone="error" message={error} /> : null}
          {interests === null && !error ? <LoadingState /> : null}
          {interests && interests.length === 0 ? (
            <Text color="textMuted">
              You haven’t picked any interests yet. Add some to filter events by them.
            </Text>
          ) : null}
          {interests && interests.length ? (
            <View
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
              accessibilityLabel="Your interests"
            >
              {interests.map((i) => (
                <Chip
                  key={i.key}
                  label={i.label}
                  selected={selected.includes(i.key)}
                  onPress={() => toggle(i.key)}
                />
              ))}
            </View>
          ) : null}
        </ScrollView>
        <Button
          label={interests?.length ? 'Edit your interests' : 'Choose interests'}
          variant="outline"
          onPress={onEditInterests}
        />
        <Button label="Done" onPress={onClose} />
      </View>
    </Modal>
  );
}
