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
const ORG_ID = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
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

function org(overrides: Record<string, unknown> = {}) {
  return {
    id: ORG_ID,
    university_id: CSU,
    owner_id: 'max',
    name: 'Robotics Club',
    category: 'student_organization',
    description: 'We build robots.',
    logo_path: null,
    contact_email: 'robots@csu.edu',
    contact_phone: null,
    website_url: null,
    instagram_handle: 'csurobots',
    kind: 'member',
    status: 'active',
    suspended_reason: null,
    suspended_at: null,
    follower_count: 3,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

const STUDENT_PERMS = ['events.view', 'events.register', 'posts.view'];
const ACTIVE_MEMBER_PERMS = [
  ...STUDENT_PERMS,
  'events.create',
  'events.manage_own',
  'posts.create',
  'organizations.manage_own',
  'analytics.view_own_events',
];

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  me: ReturnType<typeof person>;
  perms: string[];
  orgs?: Record<string, unknown>[];
  mine?: Record<string, unknown>[];
  posts?: Record<string, unknown>[];
  followers?: Record<string, unknown>[];
}) {
  const orgs = opts.orgs ?? [org()];
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? opts.perms.map((permission) => ({ permission }))
          : name === 'search_organizations'
            ? orgs
            : name === 'my_organizations'
              ? (opts.mine ?? [])
              : name === 'organization_officers'
                ? []
                : name === 'organization_analytics'
                  ? {
                      events_published: 2,
                      registrations: 10,
                      check_ins: 6,
                      past_registrations: 8,
                      past_check_ins: 6,
                      followers: 3,
                      new_followers_30d: 1,
                      posts: 1,
                      posts_30d: 1,
                      events: [],
                    }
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
      interests: [],
      profile_interests: [],
      notifications: [],
      notification_preferences: [],
      events: [],
      event_features: [],
      organizations: orgs,
      organization_followers: opts.followers ?? [],
      organization_members: [],
      posts: opts.posts ?? [],
    },
  });
}

const sam = person('sam', 'student', 'Sam Student');
const max = person('max', 'active_member', 'Max Member');

describe('Organizations (Phase 6)', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('lists organizations; students can follow but not create', async () => {
    setup({ me: sam, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/organizations' });
    expect(await screen.findByText('Robotics Club')).toBeTruthy();
    expect(screen.queryByText('Create organization')).toBeNull();
    expect(rpc).toHaveBeenCalledWith(
      'search_organizations',
      expect.objectContaining({ p_following: false }),
    );

    await fireEvent.press(screen.getByText('Robotics Club'));
    expect(await screen.findByText('We build robots.')).toBeTruthy();
    expect(screen.queryByText('Manage')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Follow' }));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'organization_followers',
        op: 'insert',
        values: expect.objectContaining({ organization_id: ORG_ID, user_id: 'sam' }),
      }),
    );
  });

  it('owners see the manage tools and analytics', async () => {
    setup({
      me: max,
      perms: ACTIVE_MEMBER_PERMS,
      mine: [org()],
      posts: [
        {
          id: 'p1',
          university_id: CSU,
          author_id: 'max',
          organization_id: ORG_ID,
          body: 'Build night Thursday!',
          image_path: null,
          event_id: null,
          audience: 'member',
          edited_at: null,
          created_at: new Date().toISOString(),
          updated_at: '',
          author: {
            id: 'max',
            display_name: 'Max Member',
            avatar_path: null,
            account_type: 'active_member',
          },
          organization: { id: ORG_ID, name: 'Robotics Club', logo_path: null },
          event: null,
        },
      ],
    });
    await renderRouter(routes, { initialUrl: `/organizations/${ORG_ID}` });
    expect(await screen.findByText('Manage')).toBeTruthy();
    expect(screen.getByText('You manage this')).toBeTruthy();
    expect(screen.getByText('Build night Thursday!')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Analytics' }));
    expect(await screen.findByText('75%')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('organization_analytics', { p_organization_id: ORG_ID });
  });

  it('validates and creates an organization', async () => {
    setup({ me: max, perms: ACTIVE_MEMBER_PERMS, orgs: [] });
    await renderRouter(routes, { initialUrl: '/organizations/new' });
    const create = await screen.findByRole('button', { name: 'Create organization' });
    await fireEvent.press(create);
    expect(await screen.findByText('Pick a category.')).toBeTruthy();
    expect(mockDb.current?.writes.filter((w) => w.table === 'organizations')).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Name'), 'Chess Club');
    await fireEvent.press(screen.getByLabelText('Academic & professional'));
    await fireEvent.press(create);
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'organizations',
        op: 'insert',
        values: expect.objectContaining({ name: 'Chess Club', category: 'academic_professional' }),
      }),
    );
  });

  it('Active Members host new events as their organization by default', async () => {
    setup({ me: max, perms: ACTIVE_MEMBER_PERMS, mine: [org()] });
    await renderRouter(routes, { initialUrl: '/events/new' });
    expect(await screen.findByText('Hosted by')).toBeTruthy();
    const chip = screen.getByRole('radio', { name: 'Robotics Club' });
    expect(chip.props.accessibilityState?.checked ?? chip.props.accessibilityState?.selected).toBe(
      true,
    );
    expect(screen.getByText(/Shows Robotics Club as the organizer/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Max Member' }));
    expect(screen.getByText('Shows you as the organizer.')).toBeTruthy();
  });

  it('students can’t post', async () => {
    setup({ me: sam, perms: STUDENT_PERMS });
    await renderRouter(routes, { initialUrl: '/posts/new' });
    expect(await screen.findByText('Posting isn’t available')).toBeTruthy();
  });
});
