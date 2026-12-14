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
  latitude: 39.71,
  longitude: -83.88,
  yard_boundary_m: 1600,
  is_active: true,
  created_at: '',
  updated_at: 'u1',
};

function person(
  id: string,
  account_type: string,
  display_name: string,
  extra: Record<string, unknown> = {},
) {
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
    ...extra,
  };
}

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

const ALUMNI = ['events.view', 'events.register', 'posts.view', 'posts.interact', 'hypeman.use'];
const ACTIVE_ALUM = [...ALUMNI, 'events.create', 'posts.create', 'analytics.view_own_events'];

const al = person('al', 'alumni', 'Al Alumni', { graduation_year: 2015 });
const pam = person('pam', 'alumni', 'Pam Pending', {
  graduation_year: 2012,
  verification_status: 'pending',
});
const ari = person('ari', 'active_alum', 'Ari Active', { graduation_year: 2012 });
const sam = person('sam', 'student', 'Sam Student');
const fay = person('fay', 'faculty', 'Fay Faculty');
const ada = person('ada', 'faculty', 'Ada Admin');

const hub = {
  account_type: 'alumni',
  graduation_year: 2015,
  in_network: false,
  has_alumni_profile: false,
  network_count: 14,
  classmates_in_network: 3,
  membership: null,
  upcoming_events: [
    {
      id: 'e1',
      title: 'Class of 2015 reunion',
      starts_at: '2027-05-01T22:00:00Z',
      ends_at: '2027-05-02T01:00:00Z',
      location_name: 'Alumni Hall',
      host_name: 'Alumni Relations',
      image_path: null,
      going_count: 41,
      reunion_class_year: 2015,
      my_class: true,
    },
    {
      id: 'e2',
      title: 'Homecoming tailgate',
      starts_at: '2027-04-01T16:00:00Z',
      ends_at: '2027-04-01T19:00:00Z',
      location_name: 'Stadium lot',
      host_name: 'Ari Active',
      image_path: null,
      going_count: 120,
      reunion_class_year: null,
      my_class: false,
    },
  ],
};

describe('Alumni hub and screens (Phase 11)', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('shows verified alumni their events, class reunion and network counts', async () => {
    setup({ me: al, perms: ALUMNI, rpcData: { alumni_hub: hub } });
    await renderRouter(routes, { initialUrl: '/alumni' });
    expect(await screen.findByText('Class of 2015 reunion')).toBeTruthy();
    expect(screen.getByText('Your class reunion')).toBeTruthy();
    expect(screen.getByText('Homecoming tailgate')).toBeTruthy();
    expect(screen.getByText('14')).toBeTruthy();
    expect(screen.getByText('Add your alumni details')).toBeTruthy();
    expect(screen.getByText('Alumni Network')).toBeTruthy();
  });

  it('keeps pending alumni on the account status screen and doesn’t call the hub', async () => {
    setup({ me: pam, perms: [] });
    await renderRouter(routes, { initialUrl: '/alumni' });
    expect(await screen.findByText('Delete account')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('alumni_hub', expect.anything());
  });

  it('keeps students out of the Alumni hub', async () => {
    setup({ me: sam, perms: ['events.view'] });
    await renderRouter(routes, { initialUrl: '/alumni' });
    expect(await screen.findByText('For alumni')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('alumni_hub', expect.anything());
  });

  it('shows the Alumni hub button on an alumni profile only', async () => {
    setup({ me: al, perms: ALUMNI });
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByText('Alumni hub')).toBeTruthy();
  });

  it('saves the alumni profile through RLS with trimmed fields and the opt-in', async () => {
    setup({ me: al, perms: ALUMNI, tables: { alumni_profiles: [] } });
    await renderRouter(routes, { initialUrl: '/alumni/profile' });
    await fireEvent.changeText(await screen.findByLabelText('Major'), '  Biology ');
    await fireEvent.press(screen.getByRole('radio', { name: 'Healthcare' }));
    await fireEvent(
      screen.getByRole('switch', { name: 'Show me in the Alumni Network' }),
      'valueChange',
      true,
    );
    await fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockDb.current?.writes).toContainEqual(
        expect.objectContaining({
          table: 'alumni_profiles',
          op: 'upsert',
          values: expect.objectContaining({
            user_id: 'al',
            major: 'Biology',
            industry: 'healthcare',
            show_in_network: true,
            degree: null,
          }),
        }),
      ),
    );
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('lists the Alumni Network and filters by industry on the server', async () => {
    setup({
      me: al,
      perms: ALUMNI,
      rpcData: {
        alumni_network: [
          {
            user_id: 'bo',
            display_name: 'Bo Grad',
            avatar_path: null,
            account_type: 'active_alum',
            graduation_year: 2014,
            degree: 'B.A.',
            major: 'History',
            current_city: 'Dayton, OH',
            industry: 'education',
            employer: 'Dayton Schools',
            position: 'Teacher',
            is_me: false,
            total_count: 1,
          },
        ],
      },
    });
    await renderRouter(routes, { initialUrl: '/alumni/network' });
    expect(await screen.findByText('Bo Grad')).toBeTruthy();
    expect(screen.getByText('Teacher at Dayton Schools')).toBeTruthy();
    expect(screen.getByText('Active Alum')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Education' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'alumni_network',
        expect.objectContaining({ p_industry: 'education', p_offset: 0 }),
      ),
    );
  });

  it('is honest that paid Active Alum isn’t available yet', async () => {
    setup({ me: al, perms: ALUMNI, tables: { alumni_memberships: [] } });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('Paid memberships are coming')).toBeTruthy();
    expect(screen.queryByText(/Buy|Subscribe|Upgrade now/)).toBeNull();
  });

  it('shows an Active Alum their membership and creator tools', async () => {
    setup({
      me: ari,
      perms: ACTIVE_ALUM,
      tables: {
        alumni_memberships: [
          {
            id: 'm1',
            user_id: 'ari',
            university_id: CSU,
            source: 'complimentary',
            status: 'active',
            starts_at: '2026-12-01T00:00:00Z',
            ends_at: null,
            provider_ref: null,
            granted_by: 'ada',
            reason: 'Alumni board',
            ended_at: null,
            ended_by: null,
            end_reason: null,
            created_at: '',
            updated_at: '',
          },
        ],
      },
    });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('You’re an Active Alum')).toBeTruthy();
    expect(await screen.findByText('Complimentary (given by your school)')).toBeTruthy();
    expect(screen.getByText('New event')).toBeTruthy();
    expect(screen.getByText('New post')).toBeTruthy();
  });

  it('shows Faculty alumni totals but not memberships', async () => {
    setup({
      me: fay,
      perms: ['events.view', 'analytics.view_university'],
      rpcData: {
        alumni_engagement_analytics: {
          days: 30,
          alumni: 37,
          active_alum: 4,
          by_decade: [{ decade: 2010, members: 22 }],
          by_decade_small_groups: 3,
          top_alumni_events: [],
        },
      },
    });
    await renderRouter(routes, { initialUrl: '/admin/alumni' });
    expect(await screen.findByText('37')).toBeTruthy();
    expect(screen.getByText('2010s: 22')).toBeTruthy();
    expect(screen.queryByText('Active Alum memberships')).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith('admin_alumni_memberships', expect.anything());
  });

  it('lets a University Admin give a complimentary Active Alum membership with a reason', async () => {
    const member = {
      id: 'al',
      display_name: 'Al Alumni',
      email: 'al@example.com',
      email_confirmed: true,
      account_type: 'alumni',
      verification_status: 'verified',
      graduation_year: 2015,
      created_at: '2026-11-01T00:00:00Z',
      is_self: false,
      admin: null,
      admin_count: 1,
      grants: [],
      role_permissions: ALUMNI,
      organizations: [],
      counts: {},
      audit: [],
    };
    setup({
      me: ada,
      perms: ['users.manage', 'roles.manage', 'analytics.view_university'],
      rpcData: { admin_member: member },
      tables: { alumni_memberships: [] },
    });
    await renderRouter(routes, { initialUrl: '/admin/members/al' });
    await fireEvent.press(await screen.findByText('Give Active Alum…'));
    await fireEvent.press(screen.getByRole('radio', { name: '1 year' }));
    await fireEvent.changeText(
      screen.getByLabelText(/Why are you giving them Active Alum/),
      'Alumni board chair',
    );
    await fireEvent.press(screen.getByText('Give Active Alum'));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'admin_set_active_alum',
        expect.objectContaining({
          p_user_id: 'al',
          p_active: true,
          p_reason: 'Alumni board chair',
        }),
      ),
    );
    const call = rpc.mock.calls.find(([name]) => name === 'admin_set_active_alum');
    const args = call?.[1] as { p_ends_at: string | null } | undefined;
    expect(args?.p_ends_at).toEqual(expect.any(String));
  });
});
