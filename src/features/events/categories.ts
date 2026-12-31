import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

import type { AccentName } from '@/theme';

import { INTEREST_CATEGORY_LABELS } from '@/features/interests';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Event categories reuse the interest categories so recommendations line up. */
export const EVENT_CATEGORIES = Object.entries(INTEREST_CATEGORY_LABELS).map(([value, label]) => ({
  value,
  label,
}));

export function categoryLabel(category: string): string {
  return INTEREST_CATEGORY_LABELS[category as keyof typeof INTEREST_CATEGORY_LABELS] ?? category;
}

const ICONS: Record<string, IconName> = {
  sports: 'basketball-outline',
  arts: 'color-palette-outline',
  culture: 'sparkles-outline',
  community: 'people-outline',
  career: 'briefcase-outline',
  lifestyle: 'cafe-outline',
  academics: 'school-outline',
};

export function categoryIcon(category: string): IconName {
  return ICONS[category] ?? 'calendar-outline';
}

/** Secondary accent splash for each event / interest category (green, yellow, orange, blue). */
const ACCENTS: Record<string, AccentName> = {
  sports: 'orange',
  arts: 'blue',
  culture: 'yellow',
  community: 'green',
  career: 'blue',
  lifestyle: 'orange',
  academics: 'green',
};

const ACCENT_CYCLE: AccentName[] = ['blue', 'green', 'orange', 'yellow'];

export function categoryAccent(category: string): AccentName {
  const known = ACCENTS[category];
  if (known) return known;
  // Free-text categories (e.g. Yard listing categories) get a stable splash by name.
  let hash = 0;
  for (const ch of category.trim().toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return ACCENT_CYCLE[hash % ACCENT_CYCLE.length] ?? 'blue';
}
