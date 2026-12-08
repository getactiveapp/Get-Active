import * as Linking from 'expo-linking';

import type { Database } from '@/types/database';

export type ReportReason = Database['public']['Enums']['report_reason'];

/** Campus feed filters. There is deliberately no "Following" feed (Jalen, 2026-12-08). */
export const FEED_SCOPES = [
  { value: 'for_you', label: 'For you' },
  { value: 'latest', label: 'Latest' },
  { value: 'school', label: 'School' },
  { value: 'organizations', label: 'Organizations' },
] as const;
export type FeedScope = (typeof FEED_SCOPES)[number]['value'];

/** Mirrors the report_reason enum (migration 3000). */
export const REPORT_REASONS: readonly { value: ReportReason; label: string }[] = [
  { value: 'spam', label: 'Spam or scam' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'sexual_content', label: 'Sexual content' },
  { value: 'self_harm', label: 'Self-harm' },
  { value: 'misinformation', label: 'False information' },
  { value: 'impersonation', label: 'Pretending to be someone else' },
  { value: 'other', label: 'Something else' },
];

export function reportReasonLabel(reason: ReportReason): string {
  return REPORT_REASONS.find((r) => r.value === reason)?.label ?? reason;
}

export const REPORT_DETAILS_MAX = 500;

/** Mirrors report_content(): "other" needs details; details max 500. */
export function validateReport(reason: ReportReason | null, details: string): string | null {
  if (!reason) return 'Choose what’s wrong.';
  const trimmed = details.trim();
  if (reason === 'other' && !trimmed) return 'Tell us what’s wrong.';
  if (trimmed.length > REPORT_DETAILS_MAX)
    return `Keep details under ${REPORT_DETAILS_MAX} characters.`;
  return null;
}

export const FRIEND_FINDER_INTRO_MAX = 140;
/** Mirrors friend_finder_settings.ask_me_about (migration 3300). */
export const FRIEND_FINDER_ASK_MAX = 80;
/** Mirrors friend_finder_swipe(): likes per rolling day. */
export const FRIEND_FINDER_DAILY_LIKES = 50;

/** Card chips: shared interests first (already ordered by the database), then "+N". */
export function cardChips(
  interests: readonly string[],
  shared: readonly string[],
  max = 3,
): { chips: { label: string; shared: boolean }[]; overflow: number } {
  const sharedSet = new Set(shared);
  const ordered = [
    ...interests.filter((i) => sharedSet.has(i)),
    ...interests.filter((i) => !sharedSet.has(i)),
  ];
  return {
    chips: ordered.slice(0, max).map((label) => ({ label, shared: sharedSet.has(label) })),
    overflow: Math.max(0, ordered.length - max),
  };
}

/** "3 new" for the Discover pill; nothing when there's no one left. */
export function newCountLabel(remaining: number): string | null {
  return remaining > 0 ? `${remaining > 99 ? '99+' : remaining} new` : null;
}

/** Deep link into the app (getactive://posts/<id>). */
export function postLink(id: string): string {
  return Linking.createURL(`/posts/${id}`);
}

export function postShareMessage(post: { id: string; body: string }, authorName: string): string {
  const body = post.body.length > 200 ? `${post.body.slice(0, 197)}…` : post.body;
  return [`${authorName} on Get Active:`, body, `Open in Get Active: ${postLink(post.id)}`].join(
    '\n',
  );
}

/** "Music, Tech & Coding +2" for match cards. */
export function sharedSummary(items: readonly string[], max = 2): string {
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} +${items.length - max}`;
}
