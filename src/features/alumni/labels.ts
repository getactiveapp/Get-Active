import type { AccountType } from '@/types/database';

/** Industries for alumni profiles (must match the check in migration 4600). */
export const INDUSTRIES = [
  { key: 'arts_media', label: 'Arts & media' },
  { key: 'business_finance', label: 'Business & finance' },
  { key: 'education', label: 'Education' },
  { key: 'engineering', label: 'Engineering' },
  { key: 'government_military', label: 'Government & military' },
  { key: 'healthcare', label: 'Healthcare' },
  { key: 'law', label: 'Law' },
  { key: 'nonprofit_community', label: 'Nonprofit & community' },
  { key: 'science_research', label: 'Science & research' },
  { key: 'sports_recreation', label: 'Sports & recreation' },
  { key: 'technology', label: 'Technology' },
  { key: 'trades', label: 'Skilled trades' },
  { key: 'student_grad_school', label: 'Grad school' },
  { key: 'other', label: 'Other' },
] as const;

export type IndustryKey = (typeof INDUSTRIES)[number]['key'];

export function isIndustry(value: unknown): value is IndustryKey {
  return typeof value === 'string' && INDUSTRIES.some((i) => i.key === value);
}

export function industryLabel(key: string | null | undefined): string | null {
  return INDUSTRIES.find((i) => i.key === key)?.label ?? null;
}

export type MembershipSource = 'complimentary' | 'stripe' | 'app_store' | 'google_play';

export const MEMBERSHIP_SOURCE_LABELS: Record<MembershipSource, string> = {
  complimentary: 'Complimentary (given by your school)',
  stripe: 'Paid subscription',
  app_store: 'Paid subscription (App Store)',
  google_play: 'Paid subscription (Google Play)',
};

export function membershipSourceLabel(source: string): string {
  return MEMBERSHIP_SOURCE_LABELS[source as MembershipSource] ?? 'Membership';
}

/** Account types that use the alumni experience (spec §13-§14). */
export function isAlumniAccount(type: AccountType | null | undefined): boolean {
  return type === 'alumni' || type === 'active_alum';
}

/** What Active Alum adds to a regular Alumni account (spec §14). */
export const ACTIVE_ALUM_BENEFITS: readonly string[] = [
  'Publish posts to your school community',
  'Create and manage events (they count as school events, so all alumni can see them)',
  'Mark events as alumni events or class reunions',
  'Track attendance for your events',
  'See analytics and engagement for your events',
  'Get AI feedback and tips for your events from HYPE MAN',
];

/** One-line summary for a network card: "B.S. Computer Science" etc. */
export function studySummary(degree: string | null, major: string | null): string | null {
  const parts = [degree, major].filter((p): p is string => Boolean(p && p.trim()));
  return parts.length ? parts.join(' · ') : null;
}

export function workSummary(position: string | null, employer: string | null): string | null {
  if (position && employer) return `${position} at ${employer}`;
  return position || employer || null;
}

/** "Dec 14, 2027": membership dates can be a year or more away, so they always show the year. */
export function formatMembershipDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(new Date(iso));
}
