import type { NotificationCategory } from '@/types/database';

export interface CategoryInfo {
  category: NotificationCategory;
  label: string;
  description: string;
  /** Can't be turned off: account decisions, and the event-start reminder. */
  locked?: boolean;
}

/** Spec §32 notification types, in the order shown in settings. */
export const NOTIFICATION_CATEGORIES: readonly CategoryInfo[] = [
  {
    category: 'account',
    label: 'Account',
    description: 'Verification and Active Member decisions. Always on.',
    locked: true,
  },
  {
    category: 'event_reminders',
    label: 'Event reminders',
    description: 'When events you’re going to start. Always on. Choose early reminders below.',
    locked: true,
  },
  {
    category: 'attendance',
    label: 'Attendance',
    description: 'When I’m Here is available and when your attendance is confirmed.',
  },
  {
    category: 'event_changes',
    label: 'Event changes',
    description: 'Time, place or cancellation changes.',
  },
  {
    category: 'posts',
    label: 'Posts',
    description:
      'New posts from organizations, Faculty/Staff and Active Alum hosting events you’re going to.',
  },

  {
    category: 'shared_posts',
    label: 'Shared posts',
    description: 'When a Friend Finder connection shares a post with you.',
  },
  {
    category: 'friend_finder',
    label: 'Friend Finder',
    description: 'Connection requests and accepted connections.',
  },
  {
    category: 'university_announcements',
    label: 'University announcements',
    description: 'Official announcements from your university.',
  },
  {
    category: 'yard',
    label: 'The Yard',
    description: 'Offers, bids, meetups and listing reviews in The Yard.',
  },
  {
    category: 'hype_man',
    label: 'HYPE MAN',
    description: 'A weekly pick of upcoming events that match your interests.',
  },
];

/** Missing preference rows mean "on" (database default). */
export function isCategoryEnabled(
  category: NotificationCategory,
  prefs: readonly { category: NotificationCategory; in_app_enabled: boolean }[],
): boolean {
  if (category === 'account' || category === 'event_reminders') return true;
  return prefs.find((p) => p.category === category)?.in_app_enabled ?? true;
}
