import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import {
  canSeeDashboard,
  openQueueTotal,
  parseOverview,
  parseUniversityAnalytics,
} from '@/features/admin';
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
  latitude: 39.71,
  longitude: -83.88,
  yard_boundary_m: 1600,
  is_active: true,
  created_at: '',
  updated_at: 'u1',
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

const MEMBER = ['events.view', 'events.register', 'posts.view', 'yard.view'];
const FACULTY = [
  ...MEMBER,
  'events.create',
  'events.manage_own',
  'analytics.view_own_events',
  'analytics.view_university',
];
const STAFF = [...MEMBER, 'events.create', 'events.manage_own', 'analytics.view_own_events'];
const ADMIN = [
  ...FACULTY,
  'events.manage_any',
  'attendance.view_university',
  'users.manage',
  'roles.manage',
  'university.manage_settings',
  'moderation.manage',
  'audit_log.view',
];

const analytics = {
  period_days: 30,
  members: { total: 120, by_type: { student: 100, faculty: 12, staff: 8 }, university_admins: 2 },
  active_users: { today: 9, last_7_days: 40, last_30_days: 77, in_period: 77 },
  events: {
    registrations_in_period: 210,
    check_ins_in_period: 150,
    held_in_period: 11,
    upcoming: 6,
  },
  participation: { students: 100, registered: 60, checked_in: 45 },
  popular_events: [
    {
      id: 'e1',
      title: 'Hoops Night',
      starts_at: '2026-12-01T23:00:00Z',
      ended: true,
      registrations: 80,
      check_ins: 61,
      likes: 20,
    },
  ],
  organizations: { active: 4, top: [] },
  posts: { created_in_period: 33 },
  campus_activity: {},
  trends: { bucket: 'week', points: [{ from: '2026-11-30', to: '2026-12-06', active_users: 30 }] },
};

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  me: ReturnType<typeof person>;
  perms: string[];
  rpcData?: Record<string, unknown>;
  tables?: Record<string, Record<string, unknown>[]>;
}) {
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? opts.perms.map((permission) => ({ permission }))
          : (opts.rpcData?.[name] ?? null),
      error: null,
    }),
  );
  mockDb.current = createMockDb({
    rpc,
    session: {
      user: { id: opts.me.id, email: `${opts.me.id}@csu.edu` },
      access_token: 't',
      refresh_token: 'r',
    },
    tables: {
      profiles: [opts.me],
      universities: [university],
      interests: [],
      profile_interests: [],
      notifications: [],
      notification_preferences: [],
      events: [],
      event_registrations: [],
      university_email_rules: [
        {
          id: 'r1',
          university_id: CSU,
          account_type: 'student',
          domain: 'csu.edu',
          required_local_suffix: null,
          example: 'jo@csu.edu',
        },
      ],
      university_organization_limits: [
        {
          university_id: CSU,
          max_organizations_per_active_member: 3,
          max_officers_per_organization: 10,
          updated_at: '',
        },
      ],
      ...opts.tables,
    },
  });
}

const sam = person('sam', 'student', 'Sam Student');
const fay = person('fay', 'faculty', 'Fay Faculty');
const stu = person('stu', 'staff', 'Stu Staff');
const ada = person('ada', 'faculty', 'Ada Admin');

describe('Admin helpers', () => {
  it('only shows the Dashboard to Faculty, Staff and permission holders', () => {
    const none = () => false;
    expect(canSeeDashboard('faculty', none)).toBe(true);
    expect(canSeeDashboard('staff', none)).toBe(true);
    expect(canSeeDashboard('student', none)).toBe(false);
    expect(canSeeDashboard('alumni', none)).toBe(false);
    expect(canSeeDashboard('active_alum', none)).toBe(false);
    expect(canSeeDashboard('student', (p) => p === 'moderation.manage')).toBe(true);
  });

  it('treats missing queues as not permitted and ignores ongoing restrictions in the total', () => {
    const o = parseOverview({
      queues: {
        pending_accounts: 2,
        content_reports: 3,
        yard_restrictions: 9,
        member_suspensions: 4,
      },
    });
    expect(o.queues.yard_review).toBeNull();
    expect(o.queues.member_suspensions).toBe(4);
    expect(openQueueTotal(o.queues)).toBe(5);
    expect(o.myEvents).toBeNull();
  });

  it('parses analytics defensively', () => {
    const a = parseUniversityAnalytics(analytics);
    expect(a.activeUsers.last7).toBe(40);
    expect(a.members.byType.faculty).toBe(12);
    expect(a.events.likes).toBe(0);
    expect(a.trends.points[0]?.registrations).toBe(0);
    expect(parseUniversityAnalytics(null).popularEvents).toEqual([]);
  });
});

describe('Dashboard and admin screens (Phase 10)', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('hides the Dashboard tab from students', async () => {
    setup({ me: sam, perms: MEMBER });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Home');
    expect(screen.queryByText('Dashboard')).toBeNull();
  });

  it('a student opening /dashboard sees the locked message on the themed screen (Phase 14)', async () => {
    setup({ me: sam, perms: MEMBER });
    await renderRouter(routes, { initialUrl: '/dashboard' });
    expect(await screen.findByText('Dashboard is for Faculty, Staff and admins')).toBeTruthy();
  });

  it('the Dashboard shows Try again, not the locked message, when permissions fail (Phase 14)', async () => {
    setup({ me: stu, perms: STAFF });
    const base = rpc.getMockImplementation()!;
    let fail = true;
    rpc.mockImplementation((name, ...rest) =>
      name === 'my_permissions' && fail
        ? Promise.resolve({ data: null, error: { message: 'Network request failed' } })
        : base(name, ...rest),
    );
    await renderRouter(routes, { initialUrl: '/dashboard' });
    expect(await screen.findByText('Try again')).toBeTruthy();
    expect(screen.queryByText('Dashboard is for Faculty, Staff and admins')).toBeNull();
    fail = false;
    await fireEvent.press(screen.getByText('Try again'));
    await waitFor(() => expect(screen.queryByText('Try again')).toBeNull());
  });

  it('shows Staff their events but not university analytics or moderation', async () => {
    setup({
      me: stu,
      perms: STAFF,
      rpcData: {
        dashboard_overview: {
          is_university_admin: false,
          university_analytics: false,
          my_events: { upcoming: 2, drafts: 1, going_upcoming: 14, check_ins_30d: 5 },
          queues: {},
        },
      },
    });
    await renderRouter(routes, { initialUrl: '/dashboard' });
    expect(await screen.findByText('Going to them')).toBeTruthy();
    expect(screen.getByText('14')).toBeTruthy();
    expect(screen.queryByText('University analytics')).toBeNull();
    expect(screen.queryByText('Open moderation hub')).toBeNull();
    expect(screen.queryByText('Members and roles')).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith('university_analytics', expect.anything());
  });

  it('shows Faculty university analytics with privacy-safe aggregates', async () => {
    setup({
      me: fay,
      perms: FACULTY,
      rpcData: {
        dashboard_overview: {
          is_university_admin: false,
          university_analytics: true,
          my_events: { upcoming: 0, drafts: 0, going_upcoming: 0, check_ins_30d: 0 },
          queues: {},
        },
        university_analytics: analytics,
      },
    });
    await renderRouter(routes, { initialUrl: '/dashboard' });
    await fireEvent.press(await screen.findByText('University analytics'));
    expect(await screen.findByText(/Hoops Night/)).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith(
      'university_analytics',
      expect.objectContaining({ p_days: 30 }),
    );
    await fireEvent.press(screen.getByText('90 days'));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'university_analytics',
        expect.objectContaining({ p_days: 90 }),
      ),
    );
  });

  it('gives admins the moderation hub with queue counts', async () => {
    setup({
      me: ada,
      perms: ADMIN,
      rpcData: {
        dashboard_overview: {
          is_university_admin: true,
          university_analytics: true,
          my_events: { upcoming: 0, drafts: 0, going_upcoming: 0, check_ins_30d: 0 },
          queues: { pending_accounts: 2, content_reports: 1, yard_review: 0, manual_check_ins: 0 },
        },
        university_analytics: analytics,
      },
    });
    await renderRouter(routes, { initialUrl: '/dashboard' });
    expect(await screen.findByText('Needs attention (3)')).toBeTruthy();
    await fireEvent.press(screen.getByText('Open moderation hub'));
    expect(await screen.findByText('Verify accounts')).toBeTruthy();
    expect(screen.queryByText('Active Member applications')).toBeNull();
  });

  it('lets an admin appoint a verified Faculty member with a reason', async () => {
    const member = {
      id: 'fay',
      display_name: 'Fay Faculty',
      email: 'fay@csu.edu',
      email_confirmed: true,
      account_type: 'faculty',
      verification_status: 'verified',
      created_at: '2026-11-01T00:00:00Z',
      is_self: false,
      admin: null,
      admin_count: 1,
      grants: [],
      role_permissions: FACULTY,
      organizations: [],
      counts: { events_created: 3 },
      audit: [],
    };
    setup({
      me: ada,
      perms: ADMIN,
      rpcData: {
        admin_list_members: [
          {
            id: 'fay',
            display_name: 'Fay Faculty',
            email: 'fay@csu.edu',
            account_type: 'faculty',
            verification_status: 'verified',
            is_admin: false,
            grant_count: 0,
            avatar_path: null,
            total_count: 1,
          },
        ],
        admin_member: member,
      },
    });
    await renderRouter(routes, { initialUrl: '/admin/members' });
    await fireEvent.press(await screen.findByLabelText(/Fay Faculty, Faculty, Verified/));
    await fireEvent.press(await screen.findByText('Make University Admin…'));
    await fireEvent.changeText(
      screen.getByLabelText(/Why are you making them/),
      'Runs student life',
    );
    await fireEvent.press(screen.getByText('Make University Admin'));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_set_university_admin', {
        p_user_id: 'fay',
        p_make: true,
        p_reason: 'Runs student life',
      }),
    );
  });

  it('shows settings read-only to Faculty without the settings permission', async () => {
    setup({ me: fay, perms: FACULTY });
    await renderRouter(routes, { initialUrl: '/admin/university' });
    expect(
      await screen.findByText('Only University Admins can change these settings.'),
    ).toBeTruthy();
    expect(screen.queryByText('Save campus settings')).toBeNull();
  });

  it('lets an admin add an email rule through RLS', async () => {
    setup({ me: ada, perms: ADMIN });
    await renderRouter(routes, { initialUrl: '/admin/email-rules' });
    await fireEvent.press(await screen.findByRole('radio', { name: 'Faculty' }));
    await fireEvent.changeText(screen.getByLabelText('Email domain'), 'CSU.edu');
    await fireEvent.changeText(screen.getByLabelText('Example address'), 'prof@csu.edu');
    await fireEvent.press(screen.getByText('Add rule'));
    await waitFor(() =>
      expect(mockDb.current?.writes).toContainEqual(
        expect.objectContaining({
          table: 'university_email_rules',
          op: 'insert',
          values: expect.objectContaining({ account_type: 'faculty', domain: 'csu.edu' }),
        }),
      ),
    );
  });

  it('lists the audit log with readable labels', async () => {
    setup({
      me: ada,
      perms: ADMIN,
      rpcData: {
        admin_audit_log: [
          {
            id: 9,
            action: 'admin.appointed',
            actor_name: 'Ada Admin',
            subject_name: 'Fay Faculty',
            created_at: '2026-12-08T15:00:00Z',
            metadata: { reason: 'Runs student life' },
            target_id: 'fay',
            target_table: 'university_admins',
            actor_id: 'ada',
          },
        ],
      },
    });
    await renderRouter(routes, { initialUrl: '/admin/audit' });
    expect(await screen.findByText('Fay Faculty')).toBeTruthy();
    expect(screen.getByText('“Runs student life”')).toBeTruthy();
  });
});
