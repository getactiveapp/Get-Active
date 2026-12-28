import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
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

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: (k: string) => Promise.resolve(store.get(k) ?? null),
    setItemAsync: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
    deleteItemAsync: (k: string) => Promise.resolve(void store.delete(k)),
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
    major: null,
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
  };
}

const BASE = ['events.view', 'events.register', 'posts.view', 'posts.interact', 'reports.create'];
const STUDENT_PERMS = [...BASE, 'community.friend_finder', 'community.next_door'];
const ALUMNI_PERMS = [...BASE, 'community.next_door'];
const FACULTY_PERMS = [...BASE, 'community.next_door', 'posts.create'];
const ADMIN_PERMS = [...STUDENT_PERMS, 'posts.create', 'posts.moderate', 'moderation.manage'];

function post(id: string, body: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    university_id: CSU,
    author_id: 'fay',
    organization_id: null,
    body,
    image_path: null,
    event_id: null,
    audience: 'university',
    like_count: 3,
    share_count: 0,
    under_review_at: null,
    edited_at: null,
    created_at: new Date().toISOString(),
    updated_at: '',
    author: { id: 'fay', display_name: 'Fay Faculty', avatar_path: null, account_type: 'faculty' },
    organization: null,
    event: null,
    ...extra,
  };
}

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  me: ReturnType<typeof person>;
  perms: string[];
  posts?: ReturnType<typeof post>[];
  feed?: { post_id: string; reason: string | null }[];
  ffSettings?: Record<string, unknown>[];
  reports?: Record<string, unknown>[];
  rpcs?: Record<string, unknown>;
}) {
  rpc.mockReset();
  const responses: Record<string, unknown> = {
    my_permissions: opts.perms.map((permission) => ({ permission })),
    campus_feed: opts.feed ?? [],
    my_post_likes: [],
    my_connections: [],
    list_open_reports: opts.reports ?? [],
    report_content: 'r1',
    resolve_report: 1,
    friend_finder_candidates: [],
    next_door_universities: [],
    next_door_events: [],
    ...opts.rpcs,
  };
  rpc.mockImplementation((name) => Promise.resolve({ data: responses[name] ?? null, error: null }));
  mockDb.current = createMockDb({
    rpc,
    session: { user: { id: opts.me.id }, access_token: 't', refresh_token: 'r' },
    tables: {
      profiles: [opts.me],
      universities: [university],
      interests: [{ key: 'music', label: 'Music', category: 'arts', sort_order: 1 }],
      profile_interests: [{ user_id: opts.me.id, interest_key: 'music' }],
      notifications: [],
      notification_preferences: [],
      events: [],
      event_features: [],
      organizations: [],
      organization_members: [],
      posts: opts.posts ?? [],
      friend_finder_settings: opts.ffSettings ?? [],
    },
  });
}

const sam = person('sam', 'student', 'Sam Student');
const al = person('al', 'alumni', 'Al Alumni');
const fay = person('fay', 'faculty', 'Fay Faculty');
const dean = person('dean', 'staff', 'Dean Admin');
const jazz = post('p1', 'Jazz Night on the Yard Friday!');
const FF_ON = [
  {
    user_id: 'sam',
    university_id: CSU,
    discoverable: true,
    show_class_year: true,
    show_shared_events: true,
    intro: '',
    ask_me_about: '',
  },
];
const BEA = {
  user_id: 'bea',
  display_name: 'Bea Student',
  avatar_path: null,
  account_type: 'student',
  major: 'Music Production',
  university_name: 'Central State University',
  class_year: 2028,
  intro: 'Bass player',
  ask_me_about: 'Open mic nights',
  interests: ['Music', 'Dance', 'Food', 'Tech'],
  shared_interests: ['Music'],
  shared_events: ['Jazz Night'],
  same_class_year: true,
  verified: true,
  remaining: 1,
};
const WILBERFORCE = {
  id: 'w1',
  name: 'Wilberforce University',
  city: 'Wilberforce',
  state: 'OH',
  latitude: 39.7075,
  longitude: -83.88056,
  website_url: 'https://www.wilberforce.edu',
  linked_university_id: null,
  on_get_active: false,
  distance_miles: 0.6,
  event_count: 1,
};
const STEP_SHOW = {
  kind: 'external',
  id: 'x1',
  nearby_university_id: 'w1',
  university_name: 'Wilberforce University',
  title: 'Homecoming Step Show',
  description: 'Greek organizations compete.',
  host_name: 'Student Activities',
  starts_at: '2030-04-10T23:00:00Z',
  ends_at: '2030-04-11T01:00:00Z',
  time_zone: 'America/New_York',
  location_name: 'Alumni Gymnasium',
  location_address: '1055 N Bickett Rd, Wilberforce, OH',
  image_path: null,
  tags: ['Greek Life', 'Music'],
  going_count: null,
  like_count: 3,
  liked: false,
  source_url: 'https://www.wilberforce.edu/events/step-show',
};

describe('Social (Phase 7)', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('shows the campus feed with reasons and likes; students cannot post and there is no following', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      posts: [jazz],
      feed: [{ post_id: 'p1', reason: 'You’re going' }],
    });
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
    expect(screen.getByText('You’re going')).toBeTruthy();
    expect(screen.getByText('Next Door')).toBeTruthy();
    expect(screen.getByText('Friend Finder')).toBeTruthy();
    expect(screen.queryByText('Post an update')).toBeNull();
    expect(screen.queryByText(/Follow/)).toBeNull();
    expect(rpc).toHaveBeenCalledWith('campus_feed', {
      p_scope: 'for_you',
      p_limit: 20,
      p_offset: 0,
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Like' }));
    expect(await screen.findByText('4')).toBeTruthy();
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'post_likes',
        op: 'insert',
        values: { post_id: 'p1', user_id: 'sam' },
      }),
    );

    await fireEvent.press(screen.getByText('School'));
    expect(rpc).toHaveBeenCalledWith('campus_feed', {
      p_scope: 'school',
      p_limit: 20,
      p_offset: 0,
    });
  });

  it('a verified member sees loading, not a locked screen, while permissions load (Phase 14)', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      posts: [jazz],
      feed: [{ post_id: 'p1', reason: null }],
    });
    let release: () => void = () => undefined;
    const base = rpc.getMockImplementation()!;
    rpc.mockImplementation((name, ...rest) =>
      name === 'my_permissions'
        ? new Promise((resolve) => {
            release = () => resolve(base(name, ...rest));
          })
        : base(name, ...rest),
    );
    await renderRouter(routes, { initialUrl: '/social' });
    await waitFor(() => expect(rpc.mock.calls.some((c) => c[0] === 'my_permissions')).toBe(true));
    expect(screen.queryByText('Social opens after verification')).toBeNull();
    release();
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
    expect(screen.queryByText('Social opens after verification')).toBeNull();
  });

  it('shows an error with Try again when permissions fail to load (Phase 14)', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      posts: [jazz],
      feed: [{ post_id: 'p1', reason: null }],
    });
    const base = rpc.getMockImplementation()!;
    let fail = true;
    rpc.mockImplementation((name, ...rest) =>
      name === 'my_permissions' && fail
        ? Promise.resolve({ data: null, error: { message: 'Network request failed' } })
        : base(name, ...rest),
    );
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Try again')).toBeTruthy();
    expect(screen.queryByText('Social opens after verification')).toBeNull();
    fail = false;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
  });

  it('the post menu lists every action (more than an Android alert can show) and hides posts', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      posts: [jazz],
      feed: [{ post_id: 'p1', reason: null }],
    });
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Post options' }));
    expect(screen.getByText('Hide from my feed')).toBeTruthy();
    expect(screen.getByText('Report post')).toBeTruthy();
    expect(screen.getByText(/^Report (?!post)/)).toBeTruthy();
    expect(screen.getByText(/^Block /)).toBeTruthy();
    await fireEvent.press(screen.getByText('Hide from my feed'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({ table: 'post_hides', op: 'insert' }),
    );
  });

  it('alumni see the feed and Next Door, but not Friend Finder', async () => {
    setup({
      me: al,
      perms: ALUMNI_PERMS,
      posts: [jazz],
      feed: [{ post_id: 'p1', reason: null }],
      rpcs: { next_door_universities: [WILBERFORCE] },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
    expect(screen.queryByText('Friend Finder')).toBeNull();
    await fireEvent.press(screen.getByText('Next Door'));
    expect(await screen.findByText('Wilberforce University')).toBeTruthy();
  });

  it('Faculty and Staff have no Friend Finder tab, even when an admin role carries the permission', async () => {
    setup({
      me: fay,
      perms: FACULTY_PERMS,
      posts: [jazz],
      feed: [{ post_id: 'p1', reason: null }],
    });
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
    expect(screen.getByText('Next Door')).toBeTruthy();
    expect(screen.queryByText('Friend Finder')).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith('friend_finder_candidates', expect.anything());
  });

  it('Staff who are University Admins still get no Friend Finder tab', async () => {
    setup({ me: dean, perms: ADMIN_PERMS });
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Next Door')).toBeTruthy();
    expect(screen.queryByText('Friend Finder')).toBeNull();
  });

  it('Friend Finder stays off until the member turns it on', async () => {
    setup({ me: sam, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));
    expect(await screen.findByText('Turn on Friend Finder')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('friend_finder_candidates', expect.anything());

    await fireEvent.press(screen.getByText('Turn on Friend Finder'));
    await fireEvent.press(await screen.findByText('Save'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'friend_finder_settings',
        op: 'upsert',
        values: expect.objectContaining({
          user_id: 'sam',
          discoverable: true,
          show_shared_events: false,
        }),
      }),
    );
  });

  it('Discover shows one person at a time; a mutual like is a match', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      ffSettings: FF_ON,
      rpcs: {
        friend_finder_candidates: [BEA],
        friend_finder_swipe: [{ result: 'matched', connection_id: 'c1' }],
      },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));
    expect(await screen.findByText('Bea Student')).toBeTruthy();
    expect(screen.getAllByText('Friend Finder').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('1 new')).toBeTruthy();
    expect(screen.getByText('Music Production · Class of 2028')).toBeTruthy();
    expect(screen.getByText('Central State University')).toBeTruthy();
    expect(screen.getByText('Going to Jazz Night')).toBeTruthy();
    // Shared interests come first, then "+N".
    expect(screen.getByText('Music')).toBeTruthy();
    expect(screen.getByText('+1')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Like Bea Student' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('friend_finder_swipe', {
        p_user_id: 'bea',
        p_action: 'like',
      }),
    );
    expect(await screen.findByText('It’s a match')).toBeTruthy();
    expect(screen.getByText('Both going to Jazz Night')).toBeTruthy();
    expect(screen.getByText('Invite to an event')).toBeTruthy();
    expect(screen.queryByText(/message/i)).toBeNull();
  });

  it('passing moves on, and the empty state can bring passes back', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      ffSettings: FF_ON,
      rpcs: {
        friend_finder_candidates: [BEA],
        friend_finder_swipe: [{ result: 'passed', connection_id: null }],
        friend_finder_reset_passes: 1,
      },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Pass on Bea Student' }));
    expect(await screen.findByText('You’re all caught up')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('friend_finder_swipe', { p_user_id: 'bea', p_action: 'pass' });
    await fireEvent.press(screen.getByText('See people you passed on'));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('friend_finder_reset_passes', undefined));
    expect(await screen.findByText('Bea Student')).toBeTruthy();
  });

  it('View Profile shows the details sheet with Ask me about, report and block', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      ffSettings: FF_ON,
      rpcs: { friend_finder_candidates: [BEA] },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'View Bea Student’s profile' }),
    );
    expect(await screen.findByText('Ask me about…')).toBeTruthy();
    expect(screen.getByText('Open mic nights')).toBeTruthy();
    expect(screen.getByText('Interests · 1 in common')).toBeTruthy();
    expect(screen.getByText('Report')).toBeTruthy();
    expect(screen.getByText('Block')).toBeTruthy();
  });

  it('Next Door lists nearby universities by distance and opens their events', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      rpcs: { next_door_universities: [WILBERFORCE], next_door_events: [STEP_SHOW] },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Next Door'));
    expect(await screen.findByText('Nearby Universities')).toBeTruthy();
    expect(screen.getByText('Discover events at other campuses')).toBeTruthy();
    expect(await screen.findByText('Wilberforce University')).toBeTruthy();
    expect(screen.getByText('0.6 miles away · 1 event')).toBeTruthy();
    expect(screen.queryByText('Manage nearby schools')).toBeNull();
    expect(screen.queryByText(/Post to Next Door/)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: /Wilberforce University/ }));
    expect(await screen.findByText('Upcoming Events')).toBeTruthy();
    expect(screen.getByText('Homecoming Step Show')).toBeTruthy();
    expect(screen.getByText('3 interested')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('next_door_events', { p_nearby_id: 'w1' });
    await fireEvent.press(screen.getByRole('button', { name: 'Like Homecoming Step Show' }));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'event_likes',
        op: 'insert',
        values: { external_event_id: 'x1', user_id: 'sam' },
      }),
    );
  });

  it('Next Door can show All schools (default) or only schools within 10, 25, 50 or 100 miles', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      rpcs: { next_door_universities: [WILBERFORCE] },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Next Door'));
    expect(await screen.findByText('Wilberforce University')).toBeTruthy();
    for (const label of ['All schools', '10 miles', '25 miles', '50 miles', '100 miles'])
      expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'All schools' }).props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    );
    // The default asks for every school (no radius).
    expect(rpc).toHaveBeenCalledWith('next_door_universities', {});

    rpc.mockImplementation((name, args) =>
      Promise.resolve({
        data:
          name === 'my_permissions'
            ? STUDENT_PERMS.map((permission) => ({ permission }))
            : name === 'next_door_universities'
              ? (args as { p_radius_miles?: number } | undefined)?.p_radius_miles === 10
                ? []
                : [WILBERFORCE]
              : null,
        error: null,
      }),
    );
    await fireEvent.press(screen.getByRole('radio', { name: '10 miles' }));
    expect(await screen.findByText('No schools within 10 miles')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('next_door_universities', { p_radius_miles: 10 });
    await fireEvent.press(screen.getByText('Show all schools'));
    expect(await screen.findByText('Wilberforce University')).toBeTruthy();
  });

  it('external event details: Like pill, View on map and the external banner', async () => {
    setup({ me: sam, perms: STUDENT_PERMS, rpcs: { next_door_events: [STEP_SHOW] } });
    await renderRouter(routes, { initialUrl: '/next-door/events/x1?kind=external' });
    expect(await screen.findByText('Homecoming Step Show')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('next_door_events', { p_kind: 'external', p_event_id: 'x1' });
    expect(screen.getByText('by Student Activities')).toBeTruthy();
    expect(screen.getByText('View on map')).toBeTruthy();
    expect(screen.getByText('3 people interested')).toBeTruthy();
    expect(screen.getByText('This is an external event from Wilberforce University')).toBeTruthy();
    expect(screen.getByText('Greek Life')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Like this event' }));
    expect(await screen.findByText('Liked · 4')).toBeTruthy();
  });

  it('University Admins manage nearby schools from Next Door', async () => {
    setup({
      me: dean,
      perms: [...ADMIN_PERMS, 'university.manage_settings'],
      rpcs: { next_door_universities: [WILBERFORCE] },
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Next Door'));
    expect(await screen.findByText('Manage nearby schools')).toBeTruthy();
  });

  it('reports a post with a reason', async () => {
    setup({ me: sam, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/report?postId=p1' });
    await fireEvent.press(await screen.findByText('Send report'));
    expect(screen.getByText('Choose what’s wrong.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Spam or scam'));
    await fireEvent.press(screen.getByText('Send report'));
    expect(await screen.findByText('Thanks for telling us')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('report_content', {
      p_reason: 'spam',
      p_post_id: 'p1',
      p_user_id: undefined,
      p_details: '',
    });
  });

  it('University Admins review reports', async () => {
    setup({
      me: dean,
      perms: ADMIN_PERMS,
      reports: [
        {
          target_kind: 'post',
          post_id: 'p9',
          reported_user_id: 'mo',
          reported_user_name: 'Mo Promoter',
          post_excerpt: 'Buy followers now',
          post_under_review: true,
          reasons: ['spam'],
          details: ['Same ad every day'],
          report_count: 3,
          first_reported_at: '',
          report_ids: ['r1', 'r2', 'r3'],
        },
        {
          target_kind: 'event',
          event_id: 'e7',
          event_title: 'Rooftop Party',
          event_starts_at: '2026-12-20T01:00:00Z',
          event_status: 'published',
          reported_user_id: 'mo',
          reported_user_name: 'Mo Promoter',
          post_under_review: false,
          reasons: ['violence'],
          details: [],
          report_count: 1,
          first_reported_at: '',
          report_ids: ['r4'],
          prior_actions_90d: 1,
        },
      ],
    });
    await renderRouter(routes, { initialUrl: '/review-reports' });
    expect(await screen.findByText('Post by Mo Promoter')).toBeTruthy();
    expect(screen.getByText('Hidden for review')).toBeTruthy();
    expect(screen.getByText('3 reports')).toBeTruthy();
    expect(screen.getByText('Rooftop Party')).toBeTruthy();
    expect(screen.getByText('Cancel event')).toBeTruthy();
    expect(screen.getByText('1 earlier action (90 days)')).toBeTruthy();
    await fireEvent.press(screen.getAllByText('Dismiss')[0]!);
    expect(rpc).toHaveBeenCalledWith('moderate_report', {
      p_report_id: 'r1',
      p_action: 'dismiss',
      p_note: undefined,
      p_suspend_days: undefined,
    });
  });

  it('a warning needs a note and can pause the account', async () => {
    setup({
      me: dean,
      perms: ADMIN_PERMS,
      reports: [
        {
          target_kind: 'user',
          reported_user_id: 'mo',
          reported_user_name: 'Mo Promoter',
          post_under_review: false,
          reasons: ['harassment'],
          details: [],
          report_count: 1,
          first_reported_at: '',
          report_ids: ['r5'],
        },
      ],
    });
    await renderRouter(routes, { initialUrl: '/review-reports' });
    await fireEvent.press(await screen.findByText('Warn member'));
    expect(screen.getByText('Add a note explaining the decision.')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('moderate_report', expect.anything());
    await fireEvent.changeText(
      screen.getByLabelText('Note (the member sees it; needed except to dismiss)'),
      'Keep messages respectful',
    );
    await fireEvent.press(screen.getByText('3 days'));
    await fireEvent.press(screen.getByText('Warn member'));
    expect(rpc).toHaveBeenCalledWith('moderate_report', {
      p_report_id: 'r5',
      p_action: 'warn',
      p_note: 'Keep messages respectful',
      p_suspend_days: 3,
    });
  });
});
