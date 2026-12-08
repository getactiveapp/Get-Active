import * as Linking from 'expo-linking';

import type { Database } from '@/types/database';

export type NextDoorTopic = Database['public']['Enums']['next_door_topic'];
export type ReportReason = Database['public']['Enums']['report_reason'];

/** Campus feed filters. There is deliberately no "Following" feed (Jalen, 2026-12-08). */
export const FEED_SCOPES = [
  { value: 'for_you', label: 'For you' },
  { value: 'latest', label: 'Latest' },
  { value: 'school', label: 'School' },
  { value: 'organizations', label: 'Organizations' },
] as const;
export type FeedScope = (typeof FEED_SCOPES)[number]['value'] | 'next_door';

/** Mirrors the next_door_topic enum (migration 3000). */
export const NEXT_DOOR_TOPICS: readonly { value: NextDoorTopic; label: string; hint: string }[] = [
  { value: 'discussion', label: 'Discussion', hint: 'Start a campus conversation' },
  { value: 'recommendation', label: 'Recommendation', hint: 'Food, study spots, services' },
  { value: 'happening', label: 'Happening now', hint: 'What’s going on around campus' },
  { value: 'community_info', label: 'Community info', hint: 'Closures, notices, reminders' },
  { value: 'campus_activity', label: 'Campus activity', hint: 'Games, practices, pop-ups' },
];

export function nextDoorTopicLabel(topic: NextDoorTopic | null | undefined): string | null {
  if (!topic) return null;
  return NEXT_DOOR_TOPICS.find((t) => t.value === topic)?.label ?? null;
}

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
