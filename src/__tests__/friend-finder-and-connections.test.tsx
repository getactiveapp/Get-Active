import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { routes } from '@/test-utils/routes';
import type { MockDb } from '@/test-utils/supabase-mock';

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

const sam = {
  id: 'sam',
  university_id: CSU,
  account_type: 'student',
  verification_status: 'verified',
  display_name: 'Sam Student',
  username: 'sam_csu',
  avatar_path: null,
  bio: '',
  job_title: null,
  graduation_year: 2027,
  major: 'Computer Science',
  verified_at: '2026-12-01T00:00:00Z',
  verification_note: null,
  created_at: '',
  updated_at: '',
};

const STUDENT_PERMS = [
  'events.view',
  'events.register',
  'posts.view',
  'posts.interact',
  'reports.create',
  'community.friend_finder',
  'community.next_door',
];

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

function candidate(id: string, name: string, remaining: number) {
  return {
    user_id: id,
    display_name: name,
    avatar_path: null,
    account_type: 'student',
    major: 'Biology',
    university_name: 'Central State University',
    class_year: 2028,
    intro: 'Always down for campus events',
    ask_me_about: 'Coffee spots',
    interests: ['Music'],
    shared_interests: ['Music'],
    shared_events: [],
    same_class_year: false,
    verified: true,
    remaining,
  };
}

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  perms?: string[];
  ffSettings?: Record<string, unknown>[];
  events?: Record<string, unknown>[];
  rpcHandler?: (name: string, args?: Record<string, unknown>) => unknown;
}) {
  rpc.mockReset();
  const perms = opts.perms ?? STUDENT_PERMS;
  const defaults: Record<string, unknown> = {
    my_permissions: perms.map((permission) => ({ permission })),
    my_roles: [],
    my_account_standing: { suspended: false },
    campus_feed: [],
    my_post_likes: [],
    my_connections: [],
    my_connections_with_events: [],
    friend_finder_candidates: [],
    friend_finder_swipe: [{ result: 'passed', connection_id: null }],
    next_door_universities: [],
    next_door_events: [],
  };
  rpc.mockImplementation((name, args) => {
    const custom = opts.rpcHandler?.(name, args as Record<string, unknown> | undefined);
    return Promise.resolve({
      data: custom !== undefined ? custom : (defaults[name] ?? null),
      error: null,
    });
  });

  mockDb.current = createMockDb({
    rpc,
    session: { user: { id: sam.id }, access_token: 't', refresh_token: 'r' },
    tables: {
      profiles: [sam],
      universities: [university],
      interests: [{ key: 'music', label: 'Music', category: 'arts', sort_order: 1 }],
      profile_interests: [{ user_id: sam.id, interest_key: 'music' }],
      notifications: [],
      notification_preferences: [],
      events: opts.events ?? [],
      event_features: [],
      event_registrations: [],
      organizations: [],
      organization_members: [],
      posts: [],
      friend_finder_settings: opts.ffSettings ?? FF_ON,
    },
  });
}

describe('Friend Finder cycling & Profile Connections', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('cycles back through passed Friend Finder profiles instead of dead-ending when multiple profiles exist', async () => {
    const passCount = new Map<string, number>();
    const passOrder: string[] = [];
    const pool = [
      { id: 'bea', name: 'Bea Student' },
      { id: 'cam', name: 'Cam Student' },
    ];

    setup({
      rpcHandler: (name, args) => {
        if (name === 'friend_finder_swipe') {
          const target = String(args?.p_user_id ?? '');
          passCount.set(target, (passCount.get(target) ?? 0) + 1);
          const idx = passOrder.indexOf(target);
          if (idx >= 0) passOrder.splice(idx, 1);
          passOrder.push(target);
          return [{ result: 'passed', connection_id: null }];
        }
        if (name === 'friend_finder_candidates') {
          const unseen = pool.filter((p) => !passCount.has(p.id));
          const passed = pool
            .filter((p) => passCount.has(p.id))
            .sort((a, b) => {
              const cDiff = (passCount.get(a.id) ?? 0) - (passCount.get(b.id) ?? 0);
              if (cDiff !== 0) return cDiff;
              return passOrder.indexOf(a.id) - passOrder.indexOf(b.id);
            });
          return [...unseen, ...passed].map((p) => candidate(p.id, p.name, unseen.length));
        }
        return undefined;
      },
    });

    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));

    // First pass: Bea, then Cam
    await fireEvent.press(await screen.findByRole('button', { name: 'Pass on Bea Student' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Pass on Cam Student' }));

    // After passing everyone in the first round, deck wraps smoothly back to Bea (oldest pass)
    expect(await screen.findByRole('button', { name: 'Pass on Bea Student' })).toBeTruthy();
    expect(screen.queryByText('You’re all caught up')).toBeNull();
  });

  it('does not tight-loop when only one eligible Friend Finder profile exists and is passed', async () => {
    let candidateCalls = 0;
    setup({
      rpcHandler: (name) => {
        if (name === 'friend_finder_candidates') {
          candidateCalls += 1;
          return [candidate('solo', 'Solo Student', candidateCalls === 1 ? 1 : 0)];
        }
        if (name === 'friend_finder_swipe') {
          return [{ result: 'passed', connection_id: null }];
        }
        return undefined;
      },
    });

    await renderRouter(routes, { initialUrl: '/social' });
    await fireEvent.press(await screen.findByText('Friend Finder'));

    expect(await screen.findByText('Solo Student')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Pass on Solo Student' }));

    // Should land on caught-up state rather than flashing Solo Student back immediately
    expect(await screen.findByText('You’re all caught up')).toBeTruthy();
  });

  it('shows matched Connections and their upcoming events on the Profile screen and opens an event on tap', async () => {
    const springJam = {
      id: 'ev-spring-jam',
      university_id: CSU,
      created_by: 'bea',
      host_name: 'Student Activities',
      host_kind: 'university',
      title: 'Spring Jam on the Quad',
      description: 'Live music and food trucks.',
      category: 'community',
      tags: [],
      starts_at: '2030-04-12T22:00:00Z',
      ends_at: '2030-04-13T01:00:00Z',
      location_name: 'Main Quad',
      location_address: '1400 Brush Row Rd, Wilberforce, OH',
      image_path: null,
      capacity: null,
      registration_required: false,
      status: 'published',
      going_count: 14,
      ticket_url: null,
      organization_id: null,
      share_with_other_campuses: false,
      alumni_event: false,
      reunion_class_year: null,
      under_review_at: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    };

    setup({
      events: [springJam],
      rpcHandler: (name) => {
        if (name === 'my_connections_with_events') {
          return [
            {
              connection_id: 'conn-1',
              user_id: 'bea',
              display_name: 'Bea Student',
              username: 'bea_music',
              avatar_path: null,
              account_type: 'student',
              major: 'Music Production',
              graduation_year: 2028,
              connected_at: '2026-12-20T00:00:00Z',
              upcoming_events: [
                {
                  id: 'ev-spring-jam',
                  title: 'Spring Jam on the Quad',
                  starts_at: '2030-04-12T22:00:00Z',
                  ends_at: '2030-04-13T01:00:00Z',
                  location_name: 'Main Quad',
                },
              ],
            },
            {
              connection_id: 'conn-2',
              user_id: 'cam',
              display_name: 'Cam Student',
              username: null,
              avatar_path: null,
              account_type: 'student',
              major: null,
              graduation_year: null,
              connected_at: '2026-12-19T00:00:00Z',
              upcoming_events: [],
            },
          ];
        }
        return undefined;
      },
    });

    await renderRouter(routes, { initialUrl: '/profile' });

    expect(await screen.findByText('Connections')).toBeTruthy();
    expect(await screen.findByText('Bea Student')).toBeTruthy();
    expect(screen.getByText('@bea_music')).toBeTruthy();
    expect(screen.getByText('Music Production · Class of 2028')).toBeTruthy();
    expect(screen.getByText('1 event')).toBeTruthy();
    expect(screen.getByText('Spring Jam on the Quad')).toBeTruthy();

    expect(screen.getByText('Cam Student')).toBeTruthy();
    expect(screen.getByText('No upcoming events yet')).toBeTruthy();

    // Tapping a connection's upcoming event navigates to /events/<id>
    await fireEvent.press(
      screen.getByRole('button', { name: 'Open event Spring Jam on the Quad' }),
    );
    await waitFor(() => {
      expect(screen.getByText('Live music and food trucks.')).toBeTruthy();
    });
  });

  it('shows a clean Connections empty state on Profile when the user has 0 matches', async () => {
    setup({
      rpcHandler: (name) => {
        if (name === 'my_connections_with_events') return [];
        return undefined;
      },
    });

    await renderRouter(routes, { initialUrl: '/profile' });

    expect(await screen.findByText('Connections')).toBeTruthy();
    expect(await screen.findByText('No connections yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Find connections' })).toBeTruthy();
  });
});
