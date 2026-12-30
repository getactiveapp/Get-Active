import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip } from '@/components/chip';
import { Button, LoadingState, Notice, Text } from '@/components/ui';
import { DATE_WINDOWS, type DateWindow, type EventSort } from '@/features/events';
import { useResponsive, useTheme } from '@/theme';
import type { Interest } from '@/types/database';

export interface EventsMoreFilters {
  dateWindow: DateWindow;
  onDateWindowChange: (window: DateWindow) => void;
  sort: EventSort;
  onSortChange: (sort: EventSort) => void;
  viewMode: 'list' | 'map';
  onViewModeChange: (mode: 'list' | 'map') => void;
  onResetAll?: () => void;
}

export interface InterestFilterSheetProps {
  visible: boolean;
  /** The member's own interests (null while loading). */
  interests: Interest[] | null;
  error: string | null;
  selected: string[];
  onChange: (keys: string[]) => void;
  onClose: () => void;
  onEditInterests: () => void;
  moreFilters?: EventsMoreFilters;
}

/** Bottom sheet on the Events tab: filter events by interests, date window, sort, and view mode. */
export function InterestFilterSheet({
  visible,
  interests,
  error,
  selected,
  onChange,
  onClose,
  onEditInterests,
  moreFilters,
}: InterestFilterSheetProps) {
  const { colors, radius, spacing } = useTheme();
  const { isWide, sheetMaxWidth } = useResponsive();
  const insets = useSafeAreaInsets();
  const toggle = (key: string) =>
    onChange(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]);

  const hasMoreActive =
    moreFilters != null &&
    (moreFilters.dateWindow !== 'upcoming' ||
      moreFilters.sort !== 'soonest' ||
      moreFilters.viewMode !== 'list');
  const hasAnyActive = selected.length > 0 || hasMoreActive;

  function clearAll() {
    onChange([]);
    if (moreFilters?.onResetAll) {
      moreFilters.onResetAll();
    } else if (moreFilters) {
      moreFilters.onDateWindowChange('upcoming');
      moreFilters.onSortChange('soonest');
      moreFilters.onViewModeChange('list');
    }
  }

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
          ...(isWide ? { width: '100%', maxWidth: sheetMaxWidth, alignSelf: 'center' } : {}),
          padding: spacing.lg,
          paddingBottom: spacing.lg + insets.bottom,
          gap: spacing.md,
          maxHeight: '80%',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text variant="heading" style={{ flex: 1 }} accessibilityRole="header">
            Filter events
          </Text>
          {hasAnyActive ? (
            <Button label="Clear" variant="ghost" size="md" fullWidth={false} onPress={clearAll} />
          ) : null}
        </View>
        <ScrollView contentContainerStyle={{ gap: spacing.lg }}>
          {moreFilters ? (
            <View style={{ gap: spacing.md }} accessibilityLabel="More filters">
              <Text variant="label">More filters</Text>
              <View style={{ gap: spacing.xs }}>
                <Text variant="caption" color="textMuted">
                  When
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  {DATE_WINDOWS.map((w) => (
                    <Chip
                      key={w.value}
                      role="radio"
                      label={w.label}
                      selected={moreFilters.dateWindow === w.value}
                      onPress={() => moreFilters.onDateWindowChange(w.value)}
                    />
                  ))}
                </View>
              </View>
              <View style={{ gap: spacing.xs }}>
                <Text variant="caption" color="textMuted">
                  Sort by
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  <Chip
                    role="radio"
                    label="Soonest"
                    selected={moreFilters.sort === 'soonest'}
                    onPress={() => moreFilters.onSortChange('soonest')}
                  />
                  <Chip
                    role="radio"
                    label="Most popular"
                    selected={moreFilters.sort === 'popular'}
                    onPress={() => moreFilters.onSortChange('popular')}
                  />
                </View>
              </View>
              <View style={{ gap: spacing.xs }}>
                <Text variant="caption" color="textMuted">
                  View
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  <Chip
                    role="radio"
                    label="List"
                    selected={moreFilters.viewMode === 'list'}
                    onPress={() => moreFilters.onViewModeChange('list')}
                  />
                  <Chip
                    role="radio"
                    label="Map"
                    selected={moreFilters.viewMode === 'map'}
                    onPress={() => moreFilters.onViewModeChange('map')}
                  />
                </View>
              </View>
            </View>
          ) : null}

          <View style={{ gap: spacing.sm }}>
            <Text variant="label">Your interests</Text>
            <Text variant="caption" color="textMuted">
              Show events tagged with any interest you pick.
            </Text>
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
          </View>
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
