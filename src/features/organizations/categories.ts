/** Mirrors the organizations.category check constraint (migration 2500). */
export const ORGANIZATION_CATEGORIES = [
  { value: 'student_organization', label: 'Student organization' },
  { value: 'greek_life', label: 'Greek life' },
  { value: 'sports_recreation', label: 'Sports & recreation' },
  { value: 'arts_culture', label: 'Arts & culture' },
  { value: 'academic_professional', label: 'Academic & professional' },
  { value: 'service_community', label: 'Service & community' },
  { value: 'faith_spiritual', label: 'Faith & spiritual' },
  { value: 'entertainment_promoter', label: 'Entertainment & promoters' },
  { value: 'business_vendor', label: 'Business & vendors' },
  { value: 'campus_office', label: 'Campus office' },
  { value: 'other', label: 'Other' },
] as const;

export type OrganizationCategory = (typeof ORGANIZATION_CATEGORIES)[number]['value'];

export function organizationCategoryLabel(value: string): string {
  return ORGANIZATION_CATEGORIES.find((c) => c.value === value)?.label ?? 'Organization';
}

export function isOrganizationCategory(value: string): value is OrganizationCategory {
  return ORGANIZATION_CATEGORIES.some((c) => c.value === value);
}
