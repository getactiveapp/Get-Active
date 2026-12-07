import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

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

const CSU = 'csu';
const university = {
  id: CSU,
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

function person(id: string, account_type: string, display_name: string) {
  return {
    id,
    university_id: CSU,
    account_type,
    verification_status: 'verified',
    display_name,
    username: null,
    avatar_path: null,
    bio: '',
    job_title: null,
    graduation_year: null,
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
  };
}

const inDays = (d: number, h = 0) =>
  new Date(Date.now() + d * 86400000 + h * 3600000).toISOString();

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: '0e5f8c1a-1b2c-4d3e-8f90-123456789abc',
    university_id: CSU,
    created_by: 'fay',
    host_name: 'Fay Faculty',
    title: 'Hoops Night',
    description: 'Pickup basketball for everyone.',
    category: 'sports',
    tags: ['basketball'],
    starts_at: inDays(2),
    ends_at: inDays(2, 2),
    location_name: 'Beacom Gym',
    location_address: null,
    image_path: null,
    capacity: null,
    registration_required: false,
    status: 'published',
    host_kind: 'university',
    ticket_url: null,
    going_count: 12,
    published_at: '',
    cancelled_at: null,
    cancellation_reason: null,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

const STUDENT_PERMS = ['events.view', 'events.register', 'posts.view'];
const FACULTY_PERMS = [...STUDENT_PERMS, 'events.create', 'events.manage_own'];

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  me: ReturnType<typeof person>;
  perms: string[];
  events?: unknown[];
  registered?: boolean;
  reminderTimes?: number[];
}) {
  const events = (opts.events ?? [event()]) as Record<string, unknown>[];
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? opts.perms.map((permission) => ({ permission }))
          : name === 'search_events'
            ? events.filter((e) => e.status === 'published')
            : name === 'recommended_events'
              ? []
              : null,
      error: null,
    }),
  );
  mockDb.current = createMockDb({
    rpc,
    session: { user: { id: opts.me.id }, access_token: 't', refresh_token: 'r' },
    tables: {
      profiles: [opts.me],
      universities: [university],
      interests: [{ key: 'basketball', label: 'Basketball', category: 'sports', sort_order: 1 }],
      profile_interests: [],
      notifications: [],
      events,
      event_reminder_preferences: opts.reminderTimes
        ? [{ user_id: opts.me.id, minutes_before: opts.reminderTimes, updated_at: '' }]
        : [],
      notification_preferences: [],
      event_registrations: opts.registered
        ? [{ event_id: event().id, user_id: opts.me.id, university_id: CSU, event: events[0] }]
        : [],
    },
  });
}

const ana = person('ana', 'student', 'Ana Student');
const fay = person('fay', 'faculty', 'Fay Faculty');
const mo = person('mo', 'active_member', 'Mo Promoter');
const ari = person('ari', 'active_alum', 'Ari Alum');

describe('Events (Phase 4)', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('lists events and filters by category; students cannot create events', async () => {
    setup({ me: ana, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/events' });
    expect(await screen.findByText('Hoops Night')).toBeTruthy();
    expect(screen.getByText('12 going')).toBeTruthy();
    expect(screen.queryByText('Create event')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Sports & Fitness'));
    expect(rpc).toHaveBeenCalledWith(
      'search_events',
      expect.objectContaining({ p_category: 'sports', p_sort: 'soonest', p_offset: 0 }),
    );
    await fireEvent.press(screen.getByLabelText('Most popular'));
    expect(rpc).toHaveBeenCalledWith(
      'search_events',
      expect.objectContaining({ p_sort: 'popular' }),
    );
  });

  it('shows event details and lets a member tap I’m Going', async () => {
    setup({ me: ana, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    expect(await screen.findByText('Hoops Night')).toBeTruthy();
    expect(screen.getByText('Beacom Gym')).toBeTruthy();
    expect(screen.getByText('Fay Faculty')).toBeTruthy();
    expect(screen.getByText('Pickup basketball for everyone.')).toBeTruthy();
    expect(screen.queryByText('Manage event')).toBeNull();
    await fireEvent.press(screen.getByText('I’m Going'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'event_registrations',
        op: 'insert',
        values: { event_id: event().id, user_id: 'ana', university_id: CSU },
      }),
    );
  });

  it('says when an event is full, requires registration, or was cancelled', async () => {
    setup({
      me: ana,
      perms: STUDENT_PERMS,
      events: [event({ capacity: 12, registration_required: true })],
    });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    expect(await screen.findByText('This event is full.')).toBeTruthy();
    expect(screen.getByText('Registration required')).toBeTruthy();
    expect(screen.queryByText('Register')).toBeNull();
  });

  it('shows the cancellation reason', async () => {
    setup({
      me: ana,
      perms: STUDENT_PERMS,
      registered: true,
      events: [event({ status: 'cancelled', cancellation_reason: 'Gym flooded.' })],
    });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    expect(await screen.findByText('This event was cancelled')).toBeTruthy();
    expect(screen.getByText('Gym flooded.')).toBeTruthy();
    expect(screen.queryByText('Can’t go anymore')).toBeNull();
  });

  it('registered members can cancel their RSVP', async () => {
    setup({ me: ana, perms: STUDENT_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    await fireEvent.press(await screen.findByText('Can’t go anymore'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({ table: 'event_registrations', op: 'delete' }),
    );
  });

  it('hosts can cancel their event with a reason', async () => {
    setup({ me: fay, perms: FACULTY_PERMS });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    expect(await screen.findByText('Manage event')).toBeTruthy();
    await fireEvent.press(screen.getByText('Cancel event…'));
    await fireEvent.changeText(
      screen.getByLabelText('Reason (shared with people going)'),
      'Gym flooded.',
    );
    await fireEvent.press(screen.getByText('Cancel event'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'events',
        op: 'update',
        values: { status: 'cancelled', cancellation_reason: 'Gym flooded.' },
      }),
    );
  });

  it('creators publish a new event; the form checks fields first', async () => {
    setup({ me: fay, perms: FACULTY_PERMS, events: [] });
    await renderRouter(routes, { initialUrl: '/events/new' });
    await fireEvent.press(await screen.findByText('Publish event'));
    expect(screen.getByText('Check the highlighted fields.')).toBeTruthy();
    expect(mockDb.current?.writes).toHaveLength(0);

    await fireEvent.changeText(screen.getByLabelText('Title'), 'Study Jam');
    await fireEvent.press(screen.getByLabelText('Academics'));
    await fireEvent.press(screen.getByLabelText('Starts'));
    await fireEvent.changeText(screen.getByLabelText('Location'), 'Hallie Q. Brown Library');
    await fireEvent.changeText(screen.getByLabelText('Capacity (optional)'), '40');
    await fireEvent.press(screen.getByText('Publish event'));
    const insert = mockDb.current?.writes.find((w) => w.table === 'events' && w.op === 'insert');
    expect(insert?.values).toEqual(
      expect.objectContaining({
        title: 'Study Jam',
        category: 'academics',
        location_name: 'Hallie Q. Brown Library',
        capacity: 40,
        status: 'published',
        created_by: 'fay',
        university_id: CSU,
      }),
    );
  });

  it('students are told event creation isn’t available to them', async () => {
    setup({ me: ana, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/events/new' });
    expect(await screen.findByText('Event creation isn’t available')).toBeTruthy();
  });

  it('Home shows upcoming events from the university', async () => {
    setup({ me: ana, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Upcoming')).toBeTruthy();
    expect(screen.getAllByText('Hoops Night').length).toBeGreaterThan(0);
    expect(screen.getByText('Choose your interests to get event recommendations.')).toBeTruthy();
  });

  it('shows a Get tickets button for outside ticket links, and tappable links in the description', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    setup({
      me: ana,
      perms: STUDENT_PERMS,
      events: [
        event({
          ticket_url: 'https://posh.vip/e/fling',
          description: 'Dress code and parking at https://csu.edu/rec.',
        }),
      ],
    });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    await fireEvent.press(await screen.findByText('Get tickets'));
    expect(open).toHaveBeenCalledWith('https://posh.vip/e/fling');
    expect(
      screen.getByText(
        'Tickets are sold by posh.vip, an outside platform. Get Active doesn’t handle payments or refunds.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText('https://csu.edu/rec'));
    expect(open).toHaveBeenCalledWith('https://csu.edu/rec');
    open.mockRestore();
  });

  it('hides Get tickets when there is no link or the event is over', async () => {
    setup({
      me: ana,
      perms: STUDENT_PERMS,
      events: [event({ ticket_url: 'https://posh.vip/e/fling', status: 'cancelled' })],
    });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    expect(await screen.findByText('This event was cancelled')).toBeTruthy();
    expect(screen.queryByText('Get tickets')).toBeNull();
  });

  it('tells members going which reminders they will get', async () => {
    setup({ me: ana, perms: STUDENT_PERMS, registered: true, reminderTimes: [1440, 15] });
    await renderRouter(routes, { initialUrl: `/events/${event().id}` });
    expect(
      await screen.findByText(
        'We’ll remind you 1 day and 15 minutes before it starts, and when it starts.',
      ),
    ).toBeTruthy();
  });

  it('members pick their reminder times; the at-start reminder stays on', async () => {
    setup({ me: ana, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/notification-settings' });
    expect(await screen.findByText('Early reminders')).toBeTruthy();
    const lockedSwitch = screen.getByLabelText('Event reminders');
    expect(lockedSwitch.props.disabled === true || lockedSwitch.props.enabled === false).toBe(true);
    expect(screen.getByLabelText('1 hour before').props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    );
    await fireEvent.press(screen.getByLabelText('1 day before'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'event_reminder_preferences',
        op: 'upsert',
        values: { user_id: 'ana', minutes_before: [1440, 60] },
      }),
    );
    await fireEvent.press(screen.getByLabelText('1 hour before'));
    await fireEvent.press(screen.getByLabelText('1 day before'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'event_reminder_preferences',
        values: { user_id: 'ana', minutes_before: [] },
      }),
    );
    expect(screen.getByText('Pick any, or none. You’ll hear when it starts.')).toBeTruthy();
  });

  it('Active Members are told alumni won’t see their event, and can add a ticket link', async () => {
    setup({ me: mo, perms: FACULTY_PERMS, events: [] });
    await renderRouter(routes, { initialUrl: '/events/new' });
    expect(
      await screen.findByText(
        'Students, Faculty and Staff can see this event. Alumni only see events from Faculty, Staff, Active Alum and University Admins.',
      ),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Spring Fling');
    await fireEvent.press(screen.getByLabelText('Lifestyle'));
    await fireEvent.press(screen.getByLabelText('Starts'));
    await fireEvent.changeText(screen.getByLabelText('Location'), 'Warehouse');
    await fireEvent.changeText(screen.getByLabelText('Ticket link (optional)'), 'posh.vip/e/x');
    await fireEvent.press(screen.getByText('Publish event'));
    expect(screen.getByText('Use the full link, starting with https://')).toBeTruthy();
    await fireEvent.changeText(
      screen.getByLabelText('Ticket link (optional)'),
      'https://posh.vip/e/fling',
    );
    await fireEvent.press(screen.getByText('Publish event'));
    const insert = mockDb.current?.writes.find((w) => w.table === 'events' && w.op === 'insert');
    expect(insert?.values).toEqual(
      expect.objectContaining({ title: 'Spring Fling', ticket_url: 'https://posh.vip/e/fling' }),
    );
  });

  it('Faculty are told everyone, including alumni, can see their event', async () => {
    setup({ me: fay, perms: FACULTY_PERMS, events: [] });
    await renderRouter(routes, { initialUrl: '/events/new' });
    expect(
      await screen.findByText('Everyone at your university can see this event, including alumni.'),
    ).toBeTruthy();
  });

  it('Active Alum are told alumni can see their event (school event)', async () => {
    setup({ me: ari, perms: FACULTY_PERMS, events: [] });
    await renderRouter(routes, { initialUrl: '/events/new' });
    expect(
      await screen.findByText('Everyone at your university can see this event, including alumni.'),
    ).toBeTruthy();
  });

  it('Home lists Popular events only at 100 or more going', async () => {
    setup({
      me: ana,
      perms: STUDENT_PERMS,
      events: [
        event({ id: 'e-big', title: 'Homecoming', going_count: 150 }),
        event({ id: 'e-small', title: 'Study Jam', going_count: 99 }),
      ],
    });
    await renderRouter(routes, { initialUrl: '/' });
    expect((await screen.findAllByText('Popular')).length).toBeGreaterThan(0);
    // Upcoming lists both; Popular adds a second Homecoming card only.
    expect(screen.getAllByText('Homecoming')).toHaveLength(2);
    expect(screen.getAllByText('Study Jam')).toHaveLength(1);
  });

  it('Home has no Popular section when nothing reaches 100 going', async () => {
    setup({ me: ana, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Upcoming')).toBeTruthy();
    expect(screen.queryByText('Popular')).toBeNull();
  });
});
