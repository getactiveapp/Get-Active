import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { auditLabel, canSeeDashboard, parseMember, parseOverview } from '@/features/admin';
import { PERMISSIONS, ROLE_PERMISSIONS } from '@/features/rbac';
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

function alumniProfile(id: string, display_name: string) {
  return {
    id,
    university_id: CSU,
    account_type: 'alumni',
    verification_status: 'verified',
    display_name,
    username: 'founder',
    avatar_path: null,
    bio: '',
    job_title: null,
    graduation_year: 2022,
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
  };
}

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  me: ReturnType<typeof alumniProfile>;
  email?: string;
  rpcData?: Record<string, unknown>;
  onRpc?: (name: string, args: unknown) => void;
}) {
  rpc.mockReset();
  rpc.mockImplementation((name, args) => {
    opts.onRpc?.(name, args);
    return Promise.resolve({
      data:
        name === 'my_permissions'
          ? PERMISSIONS.map((permission) => ({ permission }))
          : (opts.rpcData?.[name] ?? null),
      error: null,
    });
  });
  mockDb.current = createMockDb({
    rpc,
    session: {
      user: { id: opts.me.id, email: opts.email ?? 'founder@gmail.com' },
      access_token: 't',
      refresh_token: 'r',
      expires_in: 3600,
      token_type: 'bearer',
    } as never,
    tables: {
      universities: [university],
      profiles: [opts.me],
      interests: [],
      profile_interests: [],
      notifications: [],
      notification_preferences: [],
      events: [],
      event_registrations: [],
      university_email_rules: [],
      university_organization_limits: [],
    },
  });
}

describe('Owner role — unit helpers', () => {
  it('grants every permission to owner', () => {
    expect(ROLE_PERMISSIONS.owner).toEqual(PERMISSIONS);
  });

  it('shows Dashboard to an alumni Owner but not a regular alumni', () => {
    expect(canSeeDashboard('alumni', () => false)).toBe(false);
    expect(canSeeDashboard('alumni', (p) => p === 'users.manage')).toBe(true);
  });

  it('parses is_owner in dashboard overview and owner fields in member detail', () => {
    const overview = parseOverview({
      is_university_admin: true,
      is_owner: true,
      university_analytics: true,
      my_events: null,
      queues: {},
    });
    expect(overview.isOwner).toBe(true);
    expect(overview.isUniversityAdmin).toBe(true);

    const member = parseMember({
      id: 'u2',
      display_name: 'Co-Founder',
      email: 'cofounder@example.com',
      email_confirmed: true,
      account_type: 'alumni',
      verification_status: 'verified',
      created_at: '2026-12-01T00:00:00Z',
      is_self: false,
      viewer_is_owner: true,
      owner: { granted_at: '2026-12-10T00:00:00Z', granted_by: 'Founder One' },
      owner_count: 2,
      admin: null,
      admin_count: 1,
      grants: [],
      role_permissions: [],
      organizations: [],
      counts: { events_created: 0, posts: 0, check_ins: 0, yard_listings: 0 },
      audit: [],
    });
    expect(member.viewerIsOwner).toBe(true);
    expect(member.owner?.grantedBy).toBe('Founder One');
    expect(member.ownerCount).toBe(2);
    expect(auditLabel('owner.appointed')).toBe('Owner appointed');
    expect(auditLabel('owner.removed')).toBe('Owner removed');
  });
});

describe('Owner role — screens', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('shows Owner badge on Profile for an Alumni account with owner role', async () => {
    setup({
      me: alumniProfile('owner1', 'Founder One'),
      rpcData: {
        my_roles: [{ role: 'alumni' }, { role: 'owner' }],
        my_account_standing: { suspended: false },
      },
    });

    await renderRouter(routes, { initialUrl: '/profile' });

    await waitFor(() => {
      expect(screen.getByText('Founder One')).toBeTruthy();
      expect(screen.getByText('Owner')).toBeTruthy();
      expect(screen.getByText('Alumni')).toBeTruthy();
      expect(screen.getByText('Friend Finder privacy')).toBeTruthy();
      expect(screen.getByText('Alumni hub')).toBeTruthy();
    });
  });

  it('shows Owner role and full admin queues on Dashboard for an Alumni Owner', async () => {
    setup({
      me: alumniProfile('owner1', 'Founder One'),
      rpcData: {
        my_roles: [{ role: 'alumni' }, { role: 'owner' }],
        dashboard_overview: {
          is_university_admin: true,
          is_owner: true,
          university_analytics: true,
          my_events: { upcoming: 2, drafts: 1, going_upcoming: 15, check_ins_30d: 8 },
          queues: {
            pending_accounts: 3,
            active_member_applications: 1,
            content_reports: 0,
            yard_review: 0,
            manual_check_ins: 1,
            organization_contacts: 0,
            yard_restrictions: 0,
            member_suspensions: 0,
          },
        },
        university_analytics: {
          period_days: 30,
          members: { total: 100, by_type: { student: 80, alumni: 20 }, university_admins: 1 },
          active_users: { today: 5, last_7_days: 20, last_30_days: 40, in_period: 40 },
          events: {
            registrations_in_period: 80,
            check_ins_in_period: 50,
            held_in_period: 5,
            upcoming: 4,
          },
          participation: { students: 80, registered: 40, checked_in: 30 },
          popular_events: [],
          organizations: { active: 3, top: [] },
          posts: { created_in_period: 12 },
          campus_activity: {},
          trends: { bucket: 'week', points: [] },
        },
      },
    });

    await renderRouter(routes, { initialUrl: '/dashboard' });

    await waitFor(() => {
      expect(screen.getAllByText('Owner').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('Members and roles')).toBeTruthy();
      expect(screen.getByText('Verify accounts')).toBeTruthy();
    });
  });

  it('lets an Owner appoint a confirmed co-founder via owner_set_app_owner', async () => {
    const ownerCalls: unknown[] = [];
    setup({
      me: alumniProfile('owner1', 'Founder One'),
      rpcData: {
        admin_member: {
          id: 'cofounder2',
          display_name: 'Co-Founder Two',
          username: 'cofounder',
          email: 'cofounder@example.com',
          email_confirmed: true,
          avatar_path: null,
          account_type: 'alumni',
          verification_status: 'pending',
          verification_note: null,
          job_title: null,
          graduation_year: 2023,
          created_at: '2026-12-01T00:00:00Z',
          is_self: false,
          viewer_is_owner: true,
          owner: null,
          owner_count: 1,
          admin: null,
          admin_count: 1,
          grants: [],
          role_permissions: [],
          yard_restriction: null,
          organizations: [],
          counts: { events_created: 0, posts: 0, check_ins: 0, yard_listings: 0 },
          audit: [],
        },
      },
      onRpc: (name, args) => {
        if (name === 'owner_set_app_owner') ownerCalls.push(args);
      },
    });

    await renderRouter(routes, { initialUrl: '/admin/members/cofounder2' });

    await waitFor(() => {
      expect(screen.getByText('Co-Founder Two')).toBeTruthy();
      expect(screen.getByText('Make Owner…')).toBeTruthy();
    });

    await fireEvent.press(screen.getByText('Make Owner…'));
    await fireEvent.changeText(
      screen.getByLabelText('Why are you making them a Get Active Owner?'),
      'Co-founder access',
    );
    await fireEvent.press(screen.getByText('Make Owner'));

    await waitFor(() => {
      expect(ownerCalls).toEqual([
        { p_user_id: 'cofounder2', p_make: true, p_reason: 'Co-founder access' },
      ]);
    });
  });

  it('hides Make Owner and protects an Owner when viewed by a regular University Admin', async () => {
    setup({
      me: {
        ...alumniProfile('admin1', 'Dean Admin'),
        account_type: 'faculty',
        job_title: 'Dean' as never,
      },
      email: 'dean@centralstate.edu',
      rpcData: {
        admin_member: {
          id: 'owner1',
          display_name: 'Founder One',
          username: 'founder',
          email: 'founder@gmail.com',
          email_confirmed: true,
          avatar_path: null,
          account_type: 'alumni',
          verification_status: 'verified',
          verification_note: null,
          job_title: null,
          graduation_year: 2022,
          created_at: '2026-12-01T00:00:00Z',
          is_self: false,
          viewer_is_owner: false,
          owner: { granted_at: '2026-12-01T00:00:00Z', granted_by: null },
          owner_count: 1,
          admin: null,
          admin_count: 1,
          grants: [],
          role_permissions: [],
          yard_restriction: null,
          organizations: [],
          counts: { events_created: 0, posts: 0, check_ins: 0, yard_listings: 0 },
          audit: [],
        },
      },
    });

    await renderRouter(routes, { initialUrl: '/admin/members/owner1' });

    await waitFor(() => {
      expect(screen.getByText('Founder One')).toBeTruthy();
      expect(screen.getByText('Only another Owner can change this role.')).toBeTruthy();
      expect(screen.getByText('Owners can’t have verification removed.')).toBeTruthy();
    });
    expect(screen.queryByText('Remove Owner role…')).toBeNull();
    expect(screen.queryByText('Pause account…')).toBeNull();
  });

  it('lets an Owner remove the last University Admin', async () => {
    const adminCalls: unknown[] = [];
    setup({
      me: alumniProfile('owner1', 'Founder One'),
      rpcData: {
        admin_member: {
          id: 'sole-admin',
          display_name: 'Sole Faculty Admin',
          username: 'soleadmin',
          email: 'dean@centralstate.edu',
          email_confirmed: true,
          avatar_path: null,
          account_type: 'faculty',
          verification_status: 'verified',
          verification_note: null,
          job_title: 'Dean',
          graduation_year: null,
          created_at: '2026-12-01T00:00:00Z',
          is_self: false,
          viewer_is_owner: true,
          owner: null,
          owner_count: 1,
          admin: { granted_at: '2026-12-01T00:00:00Z', granted_by: null },
          admin_count: 1,
          grants: [],
          role_permissions: [],
          yard_restriction: null,
          organizations: [],
          counts: { events_created: 0, posts: 0, check_ins: 0, yard_listings: 0 },
          audit: [],
        },
      },
      onRpc: (name, args) => {
        if (name === 'admin_set_university_admin') adminCalls.push(args);
      },
    });

    await renderRouter(routes, { initialUrl: '/admin/members/sole-admin' });

    await waitFor(() => {
      expect(screen.getByText('Sole Faculty Admin')).toBeTruthy();
      expect(screen.getByText('Remove admin role…')).toBeTruthy();
    });

    await fireEvent.press(screen.getByText('Remove admin role…'));
    await fireEvent.changeText(
      screen.getByLabelText('Why are you removing their admin role? (shared with them)'),
      'Rotating campus admins',
    );
    await fireEvent.press(screen.getByText('Remove admin role'));

    await waitFor(() => {
      expect(adminCalls).toEqual([
        { p_user_id: 'sole-admin', p_make: false, p_reason: 'Rotating campus admins' },
      ]);
    });
  });
});
