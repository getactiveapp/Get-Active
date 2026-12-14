import type { AccountType } from '@/types/database';

/** Who an announcement can go to. Empty audience = everyone at the school. */
export const AUDIENCE_CHOICES: { type: AccountType; label: string }[] = [
  { type: 'student', label: 'Students' },
  { type: 'faculty', label: 'Faculty' },
  { type: 'staff', label: 'Staff' },
  { type: 'active_member', label: 'Active Members' },
  { type: 'alumni', label: 'Alumni' },
  { type: 'active_alum', label: 'Active Alum' },
];

export function audienceLabel(audience: readonly string[]): string {
  if (audience.length === 0 || audience.length === AUDIENCE_CHOICES.length) return 'Everyone';
  const labels = AUDIENCE_CHOICES.filter((c) => audience.includes(c.type)).map((c) => c.label);
  if (labels.length <= 2) return labels.join(' and ');
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

export const ANNOUNCEMENT_TITLE_MAX = 80;
export const ANNOUNCEMENT_BODY_MAX = 1000;

/** Client-side check before sending (the database checks again). */
export function validateAnnouncement(title: string, body: string): string | null {
  const t = title.trim();
  const b = body.trim();
  if (t.length < 3) return 'Add a title (at least 3 characters).';
  if (t.length > ANNOUNCEMENT_TITLE_MAX)
    return `Keep the title under ${ANNOUNCEMENT_TITLE_MAX} characters.`;
  if (b.length < 1) return 'Write the announcement.';
  if (b.length > ANNOUNCEMENT_BODY_MAX) return `Keep it under ${ANNOUNCEMENT_BODY_MAX} characters.`;
  return null;
}

export function formatAnnouncementDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}
