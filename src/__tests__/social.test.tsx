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
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
  };
}

const BASE = ['events.view', 'events.register', 'posts.view', 'posts.interact', 'reports.create'];
const STUDENT_PERMS = [...BASE, 'community.friend_finder', 'community.next_door'];
const ALUMNI_PERMS = BASE;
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
    next_door_topic: null,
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
  matches?: Record<string, unknown>[];
  reports?: Record<string, unknown>[];
}) {
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? opts.perms.map((permission) => ({ permission }))
          : name === 'campus_feed'
            ? (opts.feed ?? [])
            : name === 'my_post_likes'
              ? []
              : name === 'friend_finder_matches'
                ? (opts.matches ?? [])
                : name === 'my_connections'
                  ? []
                  : name === 'list_open_reports'
                    ? (opts.reports ?? [])
                    : name === 'request_connection'
                      ? 'pending'
                      : name === 'report_content'
                        ? 'r1'
                        : name === 'resolve_report'
                          ? 1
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
const dean = person('dean', 'staff', 'Dean Admin');
const jazz = post('p1', 'Jazz Night on the Yard Friday!');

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
    expect(screen.queryByText('New post')).toBeNull();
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

  it('alumni see only the feed (no Next Door or Friend Finder)', async () => {
    setup({ me: al, perms: ALUMNI_PERMS, posts: [jazz], feed: [{ post_id: 'p1', reason: null }] });
    await renderRouter(routes, { initialUrl: '/social' });
    expect(await screen.findByText('Jazz Night on the Yard Friday!')).toBeTruthy();
    expect(screen.queryByText('Next Door')).toBeNull();
    expect(screen.queryByText('Friend Finder')).toBeNull();
  });

  it('Friend Finder stays off until the member turns it on', async () => {
    setup({ me: sam, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));
    expect(await screen.findByText('Turn on Friend Finder')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('friend_finder_matches', expect.anything());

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

  it('shows matches by shared interests and sends a connection request', async () => {
    setup({
      me: sam,
      perms: STUDENT_PERMS,
      ffSettings: [
        {
          user_id: 'sam',
          university_id: CSU,
          discoverable: true,
          show_class_year: true,
          show_shared_events: true,
          intro: '',
        },
      ],
      matches: [
        {
          user_id: 'bea',
          display_name: 'Bea Student',
          avatar_path: null,
          account_type: 'student',
          class_year: 2028,
          intro: 'Bass player',
          shared_interests: ['Music'],
          shared_events: ['Jazz Night'],
          same_class_year: true,
          connection_status: 'none',
        },
      ],
    });
    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));
    expect(await screen.findByText('Bea Student')).toBeTruthy();
    expect(screen.getByText('Both like Music')).toBeTruthy();
    expect(screen.getByText('Both going to Jazz Night')).toBeTruthy();
    expect(screen.getByText('Class of 2028 · Same class')).toBeTruthy();
    await fireEvent.press(screen.getByText('Connect'));
    expect(await screen.findByText('Request sent')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('request_connection', { p_user_id: 'bea' });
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
      ],
    });
    await renderRouter(routes, { initialUrl: '/review-reports' });
    expect(await screen.findByText('Post by Mo Promoter')).toBeTruthy();
    expect(screen.getByText('Hidden for review')).toBeTruthy();
    expect(screen.getByText('3 reports')).toBeTruthy();
    await fireEvent.press(screen.getByText('Dismiss'));
    expect(rpc).toHaveBeenCalledWith('resolve_report', {
      p_report_id: 'r1',
      p_action: 'dismiss',
      p_note: undefined,
    });
  });
});
