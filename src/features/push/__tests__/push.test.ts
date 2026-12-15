import { describe, expect, it } from '@jest/globals';

import {
  audienceLabel,
  parseAdminAnnouncements,
  validateAnnouncement,
} from '@/features/announcements';
import { notificationHref } from '@/features/notifications';

import { parsePushDeliverySummary } from '../parse';
import {
  DEFAULT_PUSH_SETTINGS,
  describeQuietHours,
  formatClock,
  isPushEnabledFor,
  pushErrorLabel,
} from '../settings';

describe('push settings', () => {
  it('formats quiet-hour clock times', () => {
    expect(formatClock('22:00:00')).toBe('10 PM');
    expect(formatClock('07:30:00')).toBe('7:30 AM');
    expect(formatClock('00:00:00')).toBe('Midnight');
    expect(formatClock('12:00:00')).toBe('Noon');
  });

  it('describes quiet hours in campus time', () => {
    expect(describeQuietHours(DEFAULT_PUSH_SETTINGS)).toBe('Off');
    expect(describeQuietHours({ ...DEFAULT_PUSH_SETTINGS, quiet_hours_enabled: true })).toBe(
      '10 PM to 7 AM, campus time',
    );
  });

  it('treats a missing preference as push on, and in-app off as push off', () => {
    expect(isPushEnabledFor('posts', [])).toBe(true);
    expect(
      isPushEnabledFor('posts', [{ category: 'posts', in_app_enabled: true, push_enabled: false }]),
    ).toBe(false);
    expect(
      isPushEnabledFor('posts', [{ category: 'posts', in_app_enabled: false, push_enabled: true }]),
    ).toBe(false);
    // Event reminders are always on in the app; push can still be turned off.
    expect(
      isPushEnabledFor('event_reminders', [
        { category: 'event_reminders', in_app_enabled: false, push_enabled: true },
      ]),
    ).toBe(true);
  });

  it('explains delivery errors in plain language', () => {
    expect(pushErrorLabel('InvalidCredentials')).toMatch(/APNs key or Firebase/);
    expect(pushErrorLabel('DeviceNotRegistered')).toMatch(/removed/);
    expect(pushErrorLabel('http_503')).toBe('Push service error (503)');
  });

  it('parses the delivery summary defensively', () => {
    expect(
      parsePushDeliverySummary({
        days: 7,
        devices: { ios: 2, android: 1 },
        statuses: { delivered: 5, failed: 1, bogus: 9 },
        errors: [{ error: 'InvalidCredentials', count: 1 }, { nope: true }],
      }),
    ).toEqual({
      days: 7,
      devices: { ios: 2, android: 1 },
      statuses: { delivered: 5, failed: 1 },
      errors: [{ error: 'InvalidCredentials', count: 1 }],
    });
    expect(parsePushDeliverySummary(null).errors).toEqual([]);
  });
});

describe('announcements', () => {
  it('labels audiences', () => {
    expect(audienceLabel([])).toBe('Everyone');
    expect(audienceLabel(['student'])).toBe('Students');
    expect(audienceLabel(['student', 'faculty', 'staff'])).toBe('Students, Faculty and Staff');
  });

  it('validates before sending', () => {
    expect(validateAnnouncement('Hi', 'Body')).toMatch(/title/);
    expect(validateAnnouncement('Snow day', '  ')).toMatch(/Write/);
    expect(validateAnnouncement('Snow day', 'x'.repeat(1001))).toMatch(/1000/);
    expect(validateAnnouncement('Snow day', 'Classes cancelled.')).toBeNull();
  });

  it('parses the sender history', () => {
    const [a] = parseAdminAnnouncements([
      {
        id: 'a1',
        title: 'Snow day',
        body: 'Closed',
        audience: ['student'],
        author_name: 'Ada',
        created_at: '2026-12-14T15:00:00Z',
        recipient_count: 40,
        opened_count: 12,
        withdrawn_at: null,
        withdraw_reason: null,
        push: { delivered: 30, failed: 2, sending: 1, sent: 3 },
      },
      { title: 'missing id' },
    ]);
    expect(a).toMatchObject({ id: 'a1', recipientCount: 40, openedCount: 12 });
    expect(a?.push).toEqual({ delivered: 30, sent: 4, failed: 2, pending: 0, skipped: 0 });
  });

  it('opens announcements and the events list from notifications, nothing else', () => {
    const id = '0f0e0d0c-0b0a-4000-8000-000000000001';
    expect(notificationHref({ route: `/announcements/${id}` })).toBe(`/announcements/${id}`);
    expect(notificationHref({ route: '/events' })).toBe('/events');
    expect(notificationHref({ route: '/announcements/../admin' })).toBeNull();
  });
});
