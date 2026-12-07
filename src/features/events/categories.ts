import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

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
