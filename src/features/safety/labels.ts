// Phase 13 (spec §16, §17, §21, §26, §42, §44, §55, §56): plain-language copy and the pure
// rules the screens share with the server. Kept free of React Native so Jest can test it.

export type ModerationAction = 'dismiss' | 'remove_post' | 'cancel_event' | 'warn' | 'resolve';
export type ReportTargetKind = 'post' | 'user' | 'event' | 'hype_man_reply';

export const TARGET_LABELS: Record<ReportTargetKind, string> = {
  post: 'Post',
  user: 'Member',
  event: 'Event',
  hype_man_reply: 'HYPE MAN reply',
};

export function targetLabel(kind: string): string {
  return TARGET_LABELS[kind as ReportTargetKind] ?? 'Report';
}

/** Suspension lengths moderate_report() and moderation_suspend_member() accept. 0 = until lifted. */
export const SUSPEND_OPTIONS: readonly { value: number | null; label: string }[] = [
  { value: null, label: 'No suspension' },
  { value: 1, label: '1 day' },
  { value: 3, label: '3 days' },
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 0, label: 'Until lifted' },
];

export const NOTE_MAX = 500;

/** Mirrors moderate_report(): every decision except dismiss needs a note (max 500). */
export function validateDecision(
  action: ModerationAction,
  note: string,
  suspendDays: number | null,
  hasMember: boolean,
): string | null {
  const trimmed = note.trim();
  if (action !== 'dismiss' && !trimmed) return 'Add a note explaining the decision.';
  if (trimmed.length > NOTE_MAX) return `Keep the note under ${NOTE_MAX} characters.`;
  if (suspendDays !== null && (action === 'dismiss' || !hasMember))
    return 'Suspensions go with a decision about a member.';
  if (suspendDays !== null && trimmed.length < 5)
    return 'A suspension needs a reason of at least 5 characters.';
  return null;
}

/** Which buttons a report card offers. */
export function actionsFor(kind: string, hasMember: boolean): ModerationAction[] {
  const out: ModerationAction[] = [];
  if (kind === 'post') out.push('remove_post');
  if (kind === 'event') out.push('cancel_event');
  if (hasMember) out.push('warn');
  out.push('resolve', 'dismiss');
  return out;
}

export const ACTION_LABELS: Record<ModerationAction, string> = {
  dismiss: 'Dismiss',
  remove_post: 'Remove post',
  cancel_event: 'Cancel event',
  warn: 'Warn member',
  resolve: 'Mark resolved',
};

const DAY = 86_400_000;

/** "Until lifted", "Ends tomorrow", "Ends in 3 days" or "Ended". */
export function suspensionEndText(endsAt: string | null, now: Date = new Date()): string {
  if (!endsAt) return 'Until a University Admin lifts it';
  const ms = new Date(endsAt).getTime() - now.getTime();
  if (ms <= 0) return 'Ended';
  const days = Math.ceil(ms / DAY);
  if (days <= 1) return 'Ends within a day';
  return `Ends in ${days} days`;
}

export interface AccountStanding {
  suspended: boolean;
  reason: string | null;
  endsAt: string | null;
  since: string | null;
  yardRestricted: boolean;
}

export function parseStanding(raw: unknown): AccountStanding {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    suspended: o.suspended === true,
    reason: str(o.reason),
    endsAt: str(o.ends_at),
    since: str(o.since),
    yardRestricted: o.yard_restricted === true,
  };
}

/** What a suspension pauses (private.suspension_blocks) and what still works. */
export const SUSPENSION_PAUSES = [
  'Posting, liking and sharing',
  'Creating or managing events and organizations',
  'Friend Finder',
  'Listing in The Yard',
  'Sending announcements',
] as const;

export const SUSPENSION_ALLOWS = [
  'Browsing events and signing up',
  'Checking in with I’m Here',
  'HYPE MAN, notifications and your settings',
  'Downloading your data or deleting your account',
] as const;

export type DevicePermission = 'location' | 'notifications' | 'camera' | 'photos';
export type PermissionState = 'granted' | 'denied' | 'undetermined' | 'limited' | 'unavailable';

export const PERMISSION_COPY: Record<
  DevicePermission,
  { label: string; why: string; ifOff: string }
> = {
  location: {
    label: 'Location',
    why: 'Only used while you check in with I’m Here (and, if you turn on “Always”, to check you in when you arrive). Get Active keeps how far you were from the event, never where you were.',
    ifOff: 'Everything else works. To check in, ask the host to check you in by hand.',
  },
  notifications: {
    label: 'Notifications',
    why: 'Event reminders, changes to events you’re going to, and announcements from your university. Pushes never include your location.',
    ifOff: 'You still get every notice in the app’s Notifications list.',
  },
  camera: {
    label: 'Camera',
    why: 'Only when you take a profile photo or a photo for a post or listing.',
    ifOff: 'Pick a photo from your library instead.',
  },
  photos: {
    label: 'Photos',
    why: 'Only the photos you choose for your profile, a post or a listing are uploaded.',
    ifOff: 'You can still use Get Active without photos.',
  },
};

export function permissionStateLabel(state: PermissionState): string {
  switch (state) {
    case 'granted':
      return 'Allowed';
    case 'limited':
      return 'Selected photos only';
    case 'denied':
      return 'Off';
    case 'undetermined':
      return 'Not asked yet';
    default:
      return 'Not available on this device';
  }
}

/** Plain list of what Get Active keeps about location (spec §17, §55). */
export const LOCATION_FACTS = [
  'Your exact location is never stored or shown to anyone.',
  'For a check-in, the app sends one reading; the server keeps only the distance from the event and the GPS accuracy, and deletes them after 30 days.',
  'Other members, hosts and HYPE MAN never see where you are.',
  'HYPE MAN only uses your campus and city for the weather.',
] as const;

/** Section names and counts for the "Download my data" summary. */
export function exportSummary(data: Record<string, unknown>): { section: string; count: number }[] {
  return Object.entries(data)
    .filter(([, v]) => Array.isArray(v))
    .map(([k, v]) => ({ section: k.replace(/_/g, ' '), count: (v as unknown[]).length }))
    .filter((s) => s.count > 0);
}
