import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { categoryAccent } from '@/features/events';
import { Button, Input, Text } from '@/components/ui';
import { useTheme } from '@/theme';
import type { Interest } from '@/types/database';

/** How many suggestions show before "Show all". */
export const TAG_PICKER_COLLAPSED = 8;

export interface TagPickerProps {
  interests: Interest[];
  selected: string[];
  max: number;
  /** Suggest tags from this event category first. */
  category: string | null;
  onToggle: (key: string) => void;
}

/** Pure helper (tested): which tags to show for a query / category / expanded state. */
export function visibleTags(
  interests: Interest[],
  selected: string[],
  category: string | null,
  query: string,
  expanded: boolean,
): { shown: Interest[]; hidden: number } {
  const q = query.trim().toLowerCase();
  const unselected = interests.filter((i) => !selected.includes(i.key));
  if (q) {
    return { shown: unselected.filter((i) => i.label.toLowerCase().includes(q)), hidden: 0 };
  }
  const ordered = category
    ? [
        ...unselected.filter((i) => i.category === category),
        ...unselected.filter((i) => i.category !== category),
      ]
    : unselected;
  if (expanded) return { shown: ordered, hidden: 0 };
  return {
    shown: ordered.slice(0, TAG_PICKER_COLLAPSED),
    hidden: Math.max(ordered.length - TAG_PICKER_COLLAPSED, 0),
  };
}

export function TagPicker({ interests, selected, max, category, onToggle }: TagPickerProps) {
  const { spacing } = useTheme();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const chosen = interests.filter((i) => selected.includes(i.key));
  const { shown, hidden } = visibleTags(interests, selected, category, query, expanded);
  const full = selected.length >= max;
  const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.sm };

  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="label">
        Tags ({selected.length}/{max})
      </Text>
      <Text variant="caption" color="textMuted">
        Tags match your event to members with these interests.
      </Text>
      {chosen.length ? (
        <View style={row} accessibilityLabel="Chosen tags">
          {chosen.map((i) => (
            <Chip
              key={i.key}
              label={i.label}
              selected
              accent={categoryAccent(i.category)}
              onPress={() => onToggle(i.key)}
            />
          ))}
        </View>
      ) : null}
      {full ? (
        <Text variant="caption" color="textMuted">
          That’s the maximum. Tap a chosen tag to remove it.
        </Text>
      ) : (
        <>
          <Input
            label="Find a tag"
            value={query}
            onChangeText={setQuery}
            placeholder="e.g. basketball, music"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={row}>
            {shown.map((i) => (
              <Chip
                key={i.key}
                label={i.label}
                selected={false}
                accent={categoryAccent(i.category)}
                onPress={() => onToggle(i.key)}
              />
            ))}
          </View>
          {query.trim() && shown.length === 0 ? (
            <Text variant="caption" color="textMuted">
              No tags match “{query.trim()}”.
            </Text>
          ) : null}
          {!query.trim() && (hidden > 0 || expanded) ? (
            <Button
              label={expanded ? 'Show fewer tags' : `Show all tags (${hidden} more)`}
              variant="ghost"
              size="md"
              fullWidth={false}
              onPress={() => setExpanded((e) => !e)}
            />
          ) : null}
        </>
      )}
    </View>
  );
}
