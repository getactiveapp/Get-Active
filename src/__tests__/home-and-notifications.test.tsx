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
  account_type: 'student',
  verification_status: 'verified',
  display_name: 'Jo Doe',
  username: 'jodoe',
  avatar_path: null,
  bio: '',
  job_title: null,
  graduation_year: 2028,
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

function notification(id: string, title: string, read: boolean) {
  return {
    id,
    user_id: 'u1',
    university_id: 'csu',
    category: 'account',
    title,
    body: 'Welcome to Get Active at Central State University.',
    data: { route: '/profile' },
    read_at: read ? '2026-12-07T12:00:00Z' : null,
    created_at: '2026-12-07T11:00:00Z',
  };
}

const rpc = jest.fn<MockDb['rpc']>();

beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? [{ permission: 'posts.view' }, { permission: 'events.rsvp' }]
          : name === 'mark_all_notifications_read'
            ? 1
            : name === 'search_events' || name === 'recommended_events'
              ? []
              : null,
      error: null,
    }),
  );
  mockDb.current = createMockDb({
    rpc,
    tables: {
      profiles: [profile],
      universities: [university],
      interests: [
        { key: 'football', label: 'Football', category: 'sports', sort_order: 1 },
        { key: 'poetry', label: 'Poetry & Spoken Word', category: 'arts', sort_order: 2 },
        { key: 'coding', label: 'Coding', category: 'career', sort_order: 3 },
      ],
      profile_interests: [{ user_id: 'u1', interest_key: 'poetry' }],
      notifications: [notification('n1', 'You’re verified', false)],
      notification_preferences: [],
    },
  });
});

describe('Home (Phase 3)', () => {
  it('greets a verified member with campus info, the notifications bell and the HYPE MAN bubble', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText(/, Jo$/)).toBeTruthy();
    expect(screen.getByText('Central State University · Wilberforce, OH')).toBeTruthy();
    expect(screen.getByLabelText('Notifications, 1 unread')).toBeTruthy();
    expect(screen.getByLabelText('Open HYPE MAN, your campus assistant')).toBeTruthy();
    // Interests, Active Member and the notification list moved off Home.
    expect(screen.queryByText('Your interests')).toBeNull();
    expect(screen.queryByText('Become an Active Member')).toBeNull();
    expect(screen.queryByText('You’re verified')).toBeNull();
    // No events exist yet, and posts arrive in a later phase; nothing is faked.
    expect(screen.getByText('No upcoming events')).toBeTruthy();
    expect(screen.getByText('Nothing posted yet')).toBeTruthy();
  });

  it('shows a + Host an event shortcut on Home for people who can create events, and opens /events/new', async () => {
    rpc.mockImplementation((name) =>
      Promise.resolve({
        data:
          name === 'my_permissions'
            ? [{ permission: 'events.view' }, { permission: 'events.create' }]
            : name === 'search_events' ||
                name === 'recommended_events' ||
                name === 'my_organizations'
              ? []
              : null,
        error: null,
      }),
    );
    await renderRouter(routes, { initialUrl: '/' });
    const plus = await screen.findByRole('button', { name: 'Host an event' });
    await fireEvent.press(plus);
    expect(
      await screen.findByText(/Schedule a campus event with a date, time and location/),
    ).toBeTruthy();
  });

  it('hides the + Host an event shortcut on Home for students who cannot create events', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText(/, Jo$/)).toBeTruthy();
    expect(screen.getByLabelText('Search')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Host an event' })).toBeNull();
  });

  it('asks the backend for permissions once when several parts of the app need them (Phase 14)', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText(/, Jo$/)).toBeTruthy();
    const calls = rpc.mock.calls.filter(([name]) => name === 'my_permissions');
    expect(calls).toHaveLength(1);
  });

  it('keeps Become an Active Member and Interests under Settings on Profile', async () => {
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByText('Settings')).toBeTruthy();
    expect(screen.getByText('Become an Active Member')).toBeTruthy();
    expect(screen.getByText('Interests')).toBeTruthy();
  });

  it('opens notifications and marks all read through the database function', async () => {
    await renderRouter(routes, { initialUrl: '/notifications' });
    expect(await screen.findByText('You’re verified')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mark all read'));
    expect(rpc).toHaveBeenCalledWith('mark_all_notifications_read', undefined);
  });

  it('saves a notification preference and keeps account notifications locked on', async () => {
    await renderRouter(routes, { initialUrl: '/notification-settings' });
    const posts = await screen.findByLabelText('Posts');
    await fireEvent(posts, 'valueChange', false);
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'notification_preferences',
        op: 'upsert',
        values: { user_id: 'u1', category: 'posts', in_app_enabled: false },
      }),
    );
    expect(screen.getByLabelText('Account')).toBeDisabled();
    expect(screen.getByLabelText('Posts')).not.toBeDisabled();
  });

  it('saves interest changes as an add and a remove', async () => {
    await renderRouter(routes, { initialUrl: '/interests' });
    await fireEvent.press(await screen.findByLabelText('Coding'));
    await fireEvent.press(screen.getByLabelText('Poetry & Spoken Word'));
    await fireEvent.press(screen.getByText('Save interests'));
    const writes = mockDb.current?.writes ?? [];
    expect(writes).toContainEqual(
      expect.objectContaining({ table: 'profile_interests', op: 'delete' }),
    );
    expect(writes).toContainEqual(
      expect.objectContaining({
        table: 'profile_interests',
        op: 'insert',
        values: [{ user_id: 'u1', interest_key: 'coding' }],
      }),
    );
  });

  it('searches campus members and opens a member profile', async () => {
    const member = {
      ...profile,
      id: 'u2',
      display_name: 'Ana Lee',
      username: 'analee',
      bio: 'Spoken word every Thursday.',
    };
    mockDb.current?.tables.profiles?.push(member);
    mockDb.current?.tables.profile_interests?.push({ user_id: 'u2', interest_key: 'football' });
    rpc.mockImplementation((name) =>
      Promise.resolve({
        data:
          name === 'my_permissions'
            ? [{ permission: 'posts.view' }]
            : name === 'search_campus'
              ? [
                  {
                    kind: 'active_member',
                    id: 'u2',
                    title: 'Ana Lee',
                    subtitle: 'Poetry Club',
                    avatar_path: null,
                  },
                ]
              : null,
        error: null,
      }),
    );
    await renderRouter(routes, { initialUrl: '/search' });
    await fireEvent.changeText(await screen.findByLabelText('Search your campus'), 'an');
    await fireEvent.press(await screen.findByLabelText('Ana Lee, Poetry Club'));
    expect(rpc).toHaveBeenCalledWith('search_campus', { p_query: 'an', p_limit: 20, p_offset: 0 });
    expect(await screen.findByText('Spoken word every Thursday.')).toBeTruthy();
    expect(screen.getByText('Football')).toBeTruthy();
  });
});
