import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import type { MockDb } from '@/test-utils/supabase-mock';
import { routes } from '@/test-utils/routes';

const mockDb: { current: MockDb | null } = { current: null };

jest.mock('@/lib/supabase', () => {
  const { createSupabaseMock } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
    '@/test-utils/supabase-mock',
  );
  return {
    supabase: createSupabaseMock(() => {
      if (!mockDb.current) throw new Error('mock db not set');
      return mockDb.current;
    }),
    startAuthAutoRefresh: () => () => undefined,
  };
});

const { createMockDb } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
  '@/test-utils/supabase-mock',
);

const profile = {
  id: 'u1',
  university_id: 'csu',
  account_type: 'staff',
  verification_status: 'verified',
  display_name: 'Ada Admin',
  username: 'ada',
  avatar_path: null,
  bio: '',
  job_title: 'Dean',
  graduation_year: null,
  verified_at: '2026-12-01T00:00:00Z',
  verification_note: null,
  created_at: '',
  updated_at: '',
};

const university = {
  id: 'csu',
  name: 'Central State University',
  short_name: 'CSU',
  slug: 'central-state',
  city: 'Wilberforce',
  state: 'OH',
  timezone: 'America/New_York',
  is_active: true,
  created_at: '',
  updated_at: '',
};

const announcement = {
  id: '0f0e0d0c-0b0a-4000-8000-000000000001',
  university_id: 'csu',
  author_id: 'u2',
  title: 'Snow day',
  body: 'All classes are cancelled Tuesday.',
  audience: ['student'],
  recipient_count: 2,
  created_at: '2026-12-14T15:00:00Z',
  withdrawn_at: null,
  withdrawn_by: null,
  withdraw_reason: null,
};

let perms: string[] = [];
const rpc = jest.fn<MockDb['rpc']>();

beforeEach(() => {
  perms = ['posts.view', 'events.view'];
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? perms.map((permission) => ({ permission }))
          : name === 'send_university_announcement'
            ? { id: 'new', recipients: 41 }
            : name === 'admin_announcements'
              ? [
                  {
                    ...announcement,
                    author_name: 'Ada Admin',
                    opened_count: 1,
                    push: { delivered: 1, failed: 1 },
                  },
                ]
              : name === 'admin_push_delivery_summary'
                ? {
                    days: 7,
                    devices: { ios: 1, android: 0 },
                    statuses: { delivered: 1, failed: 1 },
                    errors: [{ error: 'InvalidCredentials', count: 1 }],
                  }
                : null,
      error: null,
    }),
  );
  mockDb.current = createMockDb({
    rpc,
    tables: {
      profiles: [profile],
      universities: [university],
      notifications: [],
      notification_preferences: [],
      notification_settings: [],
      event_reminder_preferences: [],
      university_announcements: [announcement],
    },
  });
});

describe('Notification settings: push (Phase 12)', () => {
  it('is honest that this build has no push setup and saves per-category push choices', async () => {
    await renderRouter(routes, { initialUrl: '/notification-settings' });
    expect(await screen.findByText('Not available in this build yet')).toBeTruthy();
    expect(screen.queryByText('Turn on push for this phone')).toBeNull();
    await fireEvent(screen.getByLabelText('Posts push'), 'valueChange', false);
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'notification_preferences',
        op: 'upsert',
        values: { user_id: 'u1', category: 'posts', push_enabled: false },
      }),
    );
  });

  it('saves quiet hours and the master push switch', async () => {
    await renderRouter(routes, { initialUrl: '/notification-settings' });
    await fireEvent(await screen.findByLabelText('Quiet hours'), 'valueChange', true);
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'notification_settings',
        op: 'upsert',
        values: expect.objectContaining({ user_id: 'u1', quiet_hours_enabled: true }),
      }),
    );
    expect(await screen.findByText('11 PM')).toBeTruthy();
    await fireEvent.press(screen.getByText('11 PM'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'notification_settings',
        values: expect.objectContaining({ quiet_start: '23:00:00', quiet_end: '07:00:00' }),
      }),
    );
    await fireEvent(screen.getByLabelText('Pushes on all my phones'), 'valueChange', false);
    expect(screen.getByLabelText('Posts push')).toBeDisabled();
  });
});

describe('University announcements (Phase 12)', () => {
  it('lists announcements meant for the member and opens one', async () => {
    await renderRouter(routes, { initialUrl: '/announcements' });
    expect(await screen.findByText('Snow day')).toBeTruthy();
    expect(screen.getByText('For Students')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Announcement: Snow day'));
    expect(await screen.findByText('All classes are cancelled Tuesday.')).toBeTruthy();
  });

  it('keeps the composer away from people without announcements.send', async () => {
    await renderRouter(routes, { initialUrl: '/admin/announcements' });
    expect(await screen.findByText('Not available')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('admin_announcements', expect.anything());
  });

  it('lets an authorized sender review, then send, and shows push delivery totals', async () => {
    perms = [...perms, 'announcements.send'];
    await renderRouter(routes, { initialUrl: '/admin/announcements' });
    expect(await screen.findByText('Push delivery, last 7 days')).toBeTruthy();
    expect(screen.getByText(/Push keys aren’t set up yet/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Library open late');
    await fireEvent.changeText(screen.getByLabelText('Message'), 'Open until 2 AM this week.');
    await fireEvent.press(screen.getByText('Students'));
    await fireEvent.press(screen.getByText('Review'));
    expect(await screen.findByText('Ready to send?')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('send_university_announcement', expect.anything());
    await fireEvent.press(screen.getByText('Send now'));
    expect(rpc).toHaveBeenCalledWith('send_university_announcement', {
      p_title: 'Library open late',
      p_body: 'Open until 2 AM this week.',
      p_audience: ['student'],
    });
    expect(await screen.findByText('Sent to 41 people.')).toBeTruthy();
  });

  it('needs a reason to withdraw', async () => {
    perms = [...perms, 'announcements.send'];
    await renderRouter(routes, { initialUrl: '/admin/announcements' });
    await fireEvent.press(await screen.findByText('Withdraw'));
    expect(screen.getByLabelText('Withdraw announcement')).toBeDisabled();
    await fireEvent.changeText(
      screen.getByLabelText('Reason (saved in the audit log)'),
      'Wrong date',
    );
    await fireEvent.press(screen.getByLabelText('Withdraw announcement'));
    expect(rpc).toHaveBeenCalledWith('withdraw_university_announcement', {
      p_id: announcement.id,
      p_reason: 'Wrong date',
    });
  });
});
