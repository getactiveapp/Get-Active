import { describe, expect, it } from '@jest/globals';

import { timeAgo } from '@/components/notification-row';
import { NOTIFICATION_CATEGORIES, isCategoryEnabled } from '@/features/notifications/categories';
import { notificationHref } from '@/features/notifications/routes';

describe('notification links', () => {
  it('opens only whitelisted in-app routes', () => {
    expect(notificationHref({ route: '/profile' })).toBe('/profile');
    expect(notificationHref({ route: '/active-member' })).toBe('/active-member');
    expect(notificationHref({ route: 'https://evil.example' })).toBeNull();
    expect(notificationHref({ route: '/yard/mine' })).toBe('/yard/mine');
    expect(notificationHref({ route: '/yard/11111111-2222-4333-8444-555555555555' })).toBe(
      '/yard/11111111-2222-4333-8444-555555555555',
    );
    expect(notificationHref({ route: '/yard/offers/11111111-2222-4333-8444-555555555555' })).toBe(
      '/yard/offers/11111111-2222-4333-8444-555555555555',
    );
    expect(notificationHref({ route: '/yard/review' })).toBe('/yard/review');
    expect(notificationHref({ route: '/' })).toBe('/');
    expect(notificationHref({ route: '/dashboard' })).toBe('/dashboard');
    expect(notificationHref({ route: '/alumni/active-alum' })).toBe('/alumni/active-alum');
    expect(notificationHref({ route: '/review-manual-check-ins' })).toBe(
      '/review-manual-check-ins',
    );
    expect(notificationHref({ route: '/review-organization-contacts' })).toBe(
      '/review-organization-contacts',
    );
    expect(notificationHref({ route: '/review-reports' })).toBe('/review-reports');
    expect(notificationHref({ route: '/admin/post-review' })).toBe('/admin/post-review');
    expect(notificationHref({ route: '/notifications' })).toBe('/notifications');
    expect(notificationHref({ route: '/yard/unknown' })).toBeNull();
    expect(notificationHref({ route: '/yard/offers/x' })).toBeNull();
    expect(notificationHref({ route: '/review-accounts/../x' })).toBeNull();
    expect(notificationHref({})).toBeNull();
    expect(notificationHref(null)).toBeNull();
    expect(notificationHref(['/profile'])).toBeNull();
    expect(notificationHref({ route: '/organizations/11111111-2222-4333-8444-555555555555' })).toBe(
      '/organizations/11111111-2222-4333-8444-555555555555',
    );
    expect(notificationHref({ route: '/organizations/new' })).toBeNull();
    expect(notificationHref({ route: '/friend-finder' })).toBe('/friend-finder');
    expect(notificationHref({ route: '/posts/11111111-2222-4333-8444-555555555555' })).toBe(
      '/posts/11111111-2222-4333-8444-555555555555',
    );
    expect(notificationHref({ route: '/posts/new' })).toBeNull();
  });
});

describe('notification preferences', () => {
  it('covers every spec §32 type and locks account notifications on', () => {
    expect(NOTIFICATION_CATEGORIES.map((c) => c.category).sort()).toEqual(
      [
        'account',
        'attendance',
        'event_changes',
        'event_reminders',
        'friend_finder',
        'hype_man',
        'posts',
        'shared_posts',
        'university_announcements',
        'yard',
      ].sort(),
    );
    expect(isCategoryEnabled('account', [{ category: 'account', in_app_enabled: false }])).toBe(
      true,
    );
  });

  it('defaults to on and respects saved choices', () => {
    expect(isCategoryEnabled('posts', [])).toBe(true);
    expect(isCategoryEnabled('posts', [{ category: 'posts', in_app_enabled: false }])).toBe(false);
  });
});

describe('timeAgo', () => {
  const now = new Date('2026-12-07T18:00:00Z');
  it('formats relative times', () => {
    expect(timeAgo('2026-12-07T17:59:40Z', now)).toBe('just now');
    expect(timeAgo('2026-12-07T17:45:00Z', now)).toBe('15m ago');
    expect(timeAgo('2026-12-07T15:00:00Z', now)).toBe('3h ago');
    expect(timeAgo('2026-12-05T18:00:00Z', now)).toBe('2d ago');
  });
});
