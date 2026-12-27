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

const mockLocation = {
  status: 'granted' as 'granted' | 'denied' | 'undetermined',
  canAskAgain: true,
  fix: { latitude: 39.7101, longitude: -83.8801, accuracy: 8 } as {
    latitude: number;
    longitude: number;
    accuracy: number | null;
  },
  mocked: false,
  watchFails: false,
  currentFails: false,
  background: 'undetermined' as 'granted' | 'denied' | 'undetermined',
  geofencing: [] as unknown[],
};

jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: (k: string) => Promise.resolve(store.get(k) ?? null),
    setItemAsync: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
    deleteItemAsync: (k: string) => Promise.resolve(void store.delete(k)),
  };
});

jest.mock('expo-location', () => {
  const pos = () => ({
    coords: {
      ...mockLocation.fix,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
    mocked: mockLocation.mocked,
  });
  return {
    PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
    Accuracy: { High: 4, Highest: 5 },
    getForegroundPermissionsAsync: () =>
      Promise.resolve({ status: mockLocation.status, canAskAgain: mockLocation.canAskAgain }),
    requestForegroundPermissionsAsync: () => {
      if (mockLocation.canAskAgain) mockLocation.status = 'granted';
      return Promise.resolve({
        status: mockLocation.status,
        canAskAgain: mockLocation.canAskAgain,
      });
    },
    GeofencingEventType: { Enter: 1, Exit: 2 },
    getBackgroundPermissionsAsync: () =>
      Promise.resolve({ status: mockLocation.background, canAskAgain: true }),
    requestBackgroundPermissionsAsync: () => {
      if (mockLocation.background === 'undetermined') mockLocation.background = 'granted';
      return Promise.resolve({ status: mockLocation.background, canAskAgain: true });
    },
    startGeofencingAsync: (_task: string, regions: unknown[]) => {
      mockLocation.geofencing = regions;
      return Promise.resolve();
    },
    stopGeofencingAsync: () => {
      mockLocation.geofencing = [];
      return Promise.resolve();
    },
    hasStartedGeofencingAsync: () => Promise.resolve(mockLocation.geofencing.length > 0),
    hasServicesEnabledAsync: () => Promise.resolve(true),
    getCurrentPositionAsync: () =>
      mockLocation.currentFails
        ? Promise.reject(new Error('Location request failed due to unsatisfied device settings'))
        : Promise.resolve(pos()),
    watchPositionAsync: (_opts: unknown, cb: (p: ReturnType<typeof pos>) => void) => {
      if (mockLocation.watchFails)
        return Promise.reject(
          new Error('Location request failed due to unsatisfied device settings'),
        );
      cb(pos());
      return Promise.resolve({ remove: () => undefined });
    },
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
    starts_at: inDays(0, 0.1),
    ends_at: inDays(0, 2),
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

const MEMBER_PERMS = [
  'events.view',
  'events.register',
  'attendance.check_in',
  'attendance.view_own',
];
const HOST_PERMS = [
  ...MEMBER_PERMS,
  'events.create',
  'events.manage_own',
  'attendance.view_own_events',
];
const ALUMNI_PERMS = [...MEMBER_PERMS];
const ADMIN_PERMS = [
  ...MEMBER_PERMS,
  'events.create',
  'events.manage_any',
  'attendance.view_university',
  'roles.manage',
];
const EVENT_ID = event().id;
const fence = {
  event_id: EVENT_ID,
  university_id: CSU,
  latitude: 39.71,
  longitude: -83.88,
  radius_m: 50,
  opens_minutes_before: 15,
  updated_by: 'fay',
  created_at: '',
  updated_at: '',
};
function attendanceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'att-1',
    event_id: EVENT_ID,
    user_id: 'ana',
    university_id: CSU,
    checked_in_at: new Date().toISOString(),
    status: 'verified',
    method: 'geofence',
    distance_m: 14,
    accuracy_m: 8,
    radius_m: 100,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
    ...overrides,
  };
}

const rpc = jest.fn<MockDb['rpc']>();

function setup(opts: {
  me: ReturnType<typeof person>;
  perms: string[];
  events?: Record<string, unknown>[];
  registered?: boolean;
  geofence?: boolean;
  attendance?: Record<string, unknown>[];
  checkIn?: Record<string, unknown>;
  rpcData?: Record<string, unknown>;
}) {
  const events = opts.events ?? [event()];
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? opts.perms.map((permission) => ({ permission }))
          : name === 'check_in'
            ? [
                opts.checkIn ?? {
                  outcome: 'verified',
                  distance_m: 14,
                  radius_m: 100,
                  checked_in_at: new Date().toISOString(),
                },
              ]
            : (opts.rpcData?.[name] ?? null),
      error: null,
    }),
  );
  mockDb.current = createMockDb({
    rpc,
    session: {
      user: {
        id: opts.me.id,
        email: opts.me.id === 'ana' ? 'ana.s@csu.edu' : `${opts.me.id}@csu.edu`,
      },
      access_token: 't',
      refresh_token: 'r',
    },
    tables: {
      profiles: [opts.me],
      universities: [university],
      interests: [],
      university_email_rules: [
        {
          id: 1,
          university_id: CSU,
          account_type: 'student',
          domain: 'csu.edu',
          required_local_suffix: '.s',
          example: 'jo.s@csu.edu',
        },
      ],
      profile_interests: [],
      notifications: [],
      events,
      event_features: [],
      event_reminder_preferences: [],
      notification_preferences: [],
      event_geofences: opts.geofence === false ? [] : [fence],
      event_attendance: opts.attendance ?? [],
      event_registrations: opts.registered
        ? [{ event_id: EVENT_ID, user_id: opts.me.id, university_id: CSU, event: events[0] }]
        : [],
    },
  });
}

const ana = person('ana', 'student', 'Ana Student');
const fay = person('fay', 'faculty', 'Fay Faculty');
const al = person('al', 'alumni', 'Al Alumni');
const adam = person('adam', 'staff', 'Adam Admin');

describe('Attendance (Phase 5)', () => {
  beforeEach(() => {
    mockDb.current = null;
    mockLocation.status = 'granted';
    mockLocation.canAskAgain = true;
    mockLocation.fix = { latitude: 39.7101, longitude: -83.8801, accuracy: 8 };
    mockLocation.mocked = false;
    mockLocation.watchFails = false;
    mockLocation.currentFails = false;
    mockLocation.background = 'undetermined';
    mockLocation.geofencing = [];
  });

  it('turns on I’m Here inside the area and verifies on the server', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/You’re at the event/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'I’m Here' });
    expect(button.props.accessibilityState?.disabled).toBeFalsy();
    await fireEvent.press(button);
    expect(await screen.findByText('You’re checked in')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith(
      'check_in',
      expect.objectContaining({ p_event_id: EVENT_ID, p_accuracy_m: 8, p_mocked: false }),
    );
    // Nothing else writes attendance from the app.
    expect(mockDb.current?.writes.filter((w) => w.table === 'event_attendance')).toEqual([]);
  });

  it('hides I’m Here outside the area and explains the distance', async () => {
    mockLocation.fix = { latitude: 39.713, longitude: -83.88, accuracy: 8 };
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/You’re about 334 m away/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I’m Here' })).toBeNull();
  });

  it('waits for a precise fix when GPS is poor', async () => {
    mockLocation.fix = { latitude: 39.71, longitude: -83.88, accuracy: 400 };
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/Waiting for a more precise GPS signal/)).toBeTruthy();
    expect(screen.getByText('Check in without location')).toBeTruthy();
  });

  it('says so when the phone can’t provide a location, with Try again', async () => {
    mockLocation.watchFails = true;
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/couldn’t read your location on this phone/)).toBeTruthy();
    expect(screen.getByText('Check in without location')).toBeTruthy();
    mockLocation.watchFails = false;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText(/You’re at the event/)).toBeTruthy();
  });

  it('asks for location first, and points to Settings once it’s denied', async () => {
    mockLocation.status = 'undetermined';
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('Allow location'));
    expect(await screen.findByText(/You’re at the event/)).toBeTruthy();
  });

  it('shows Open Settings when location is blocked', async () => {
    mockLocation.status = 'denied';
    mockLocation.canAskAgain = false;
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('Open Settings'));
    expect(open).toHaveBeenCalled();
  });

  it('shows the server’s reason when it refuses, with Try again', async () => {
    setup({
      me: ana,
      perms: MEMBER_PERMS,
      registered: true,
      checkIn: { outcome: 'outside_area', distance_m: 160, radius_m: 100, checked_in_at: null },
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/here` });
    expect(await screen.findByText('You’re not at the event yet')).toBeTruthy();
    expect(screen.getByText(/about 160 m from the check-in area/)).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('verification screen names a location failure, not a connection problem', async () => {
    mockLocation.currentFails = true;
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/here` });
    expect(await screen.findByText(/couldn’t read your location on this phone/)).toBeTruthy();
    expect(screen.queryByText(/Check your connection/)).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith('check_in', expect.anything());
    mockLocation.currentFails = false;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('You’re checked in')).toBeTruthy();
  });

  it('verification screen opened directly asks for location, then checks in (Phase 14)', async () => {
    mockLocation.status = 'undetermined';
    mockLocation.canAskAgain = true;
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/here` });
    expect(await screen.findByText('You’re checked in')).toBeTruthy();
  });

  it('verification screen explains blocked location and offers Open Settings (Phase 14)', async () => {
    mockLocation.status = 'denied';
    mockLocation.canAskAgain = false;
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/here` });
    expect(await screen.findByText('Location is off')).toBeTruthy();
    expect(screen.getByText(/blocked for Get Active/)).toBeTruthy();
    expect(screen.getByText('Open Settings')).toBeTruthy();
    expect(screen.getByText('Check in without location')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith('check_in', expect.anything());
  });

  it('asks members to tap I’m Going first, and says when I’m Here opens', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, registered: false });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/Tap I’m Going first/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I’m Here' })).toBeNull();
  });

  it('says when I’m Here opens for later events', async () => {
    setup({
      me: ana,
      perms: MEMBER_PERMS,
      registered: true,
      events: [event({ starts_at: inDays(2), ends_at: inDays(2, 2) })],
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/Opens at .* \(15 minutes before the start\)/)).toBeTruthy();
  });

  it('shows you’re checked in, and hides Can’t go anymore', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, registered: true, attendance: [attendanceRow()] });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText('You’re here ✓')).toBeTruthy();
    expect(screen.queryByText('Can’t go anymore')).toBeNull();
  });

  it('alumni get I’m Here for the events they can see', async () => {
    setup({ me: al, perms: ALUMNI_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/You’re at the event/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I’m Here' })).toBeTruthy();
  });

  it('shows the description in About without duplicating the location card', async () => {
    setup({
      me: ana,
      perms: MEMBER_PERMS,
      events: [event({ location_address: '1 Gym Road, Wilberforce, OH' })],
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText('About')).toBeTruthy();
    expect(screen.getByText('Pickup basketball for everyone.')).toBeTruthy();
    expect(screen.getAllByText('1 Gym Road, Wilberforce, OH').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Where:/)).toBeNull();
  });

  it('offers automatic check-in as an optional “Always” upgrade, with I’m Here still there', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText('Automatic check-in')).toBeTruthy();
    expect(screen.getByText('Optional')).toBeTruthy();
    expect(screen.getByText(/never saves where you are/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I’m Here' })).toBeTruthy();
    await fireEvent.press(screen.getByText('Turn on automatic check-in'));
    expect(await screen.findByText(/^On\. When you arrive/)).toBeTruthy();
    expect(mockLocation.background).toBe('granted');
    await fireEvent.press(screen.getByText('Turn off'));
    expect(await screen.findByText('Turn on automatic check-in')).toBeTruthy();
    expect(mockLocation.geofencing).toEqual([]);
  });

  it('keeps automatic check-in off, with a plain message, when “Always” is refused', async () => {
    mockLocation.background = 'denied';
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('Turn on automatic check-in'));
    expect(await screen.findByText(/You chose not to allow “Always”/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I’m Here' })).toBeTruthy();
  });

  it('shows a pending manual check-in as sent for review, not as verified', async () => {
    setup({
      me: ana,
      perms: MEMBER_PERMS,
      registered: true,
      attendance: [attendanceRow({ status: 'pending', method: 'manual', distance_m: null })],
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText('Check-in sent for review')).toBeTruthy();
    expect(screen.queryByText('You’re here ✓')).toBeNull();
  });

  it('offers the manual form only when the phone can’t share a location', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/You’re at the event/)).toBeTruthy();
    expect(screen.queryByText('Check in without location')).toBeNull();
  });

  it('sends a manual check-in: location blocked, form checked, then pending review', async () => {
    mockLocation.status = 'denied';
    mockLocation.canAskAgain = false;
    setup({
      me: ana,
      perms: MEMBER_PERMS,
      registered: true,
      rpcData: {
        manual_check_in: [{ outcome: 'requested', attendance_id: 'att-9' }],
      },
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('Check in without location'));

    // Wrong email, no name: nothing is sent.
    await fireEvent.changeText(await screen.findByLabelText('Student email'), 'ana@gmail.com');
    await fireEvent.press(screen.getByText('Send for review'));
    expect(screen.getByText('Enter your first and last name.')).toBeTruthy();
    expect(screen.getByText(/doesn’t look like a school email/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('manual_check_in', expect.anything());

    await fireEvent.changeText(screen.getByLabelText('Full name'), 'Ana Student');
    await fireEvent.changeText(screen.getByLabelText('Class year'), '2028');
    await fireEvent.changeText(screen.getByLabelText('Student email'), 'Ana.S@csu.edu');
    await fireEvent.press(screen.getByText('Send for review'));
    expect(await screen.findByText('Sent for review')).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('manual_check_in', {
      p_event_id: EVENT_ID,
      p_full_name: 'Ana Student',
      p_class_year: 2028,
      p_student_email: 'ana.s@csu.edu',
      p_reason: 'permission_denied',
    });
    // The app never writes attendance itself.
    expect(mockDb.current?.writes.filter((w) => w.table === 'event_attendance')).toEqual([]);
  });

  it('shows the server’s answer on the field it refused', async () => {
    mockLocation.status = 'denied';
    mockLocation.canAskAgain = false;
    setup({
      me: ana,
      perms: MEMBER_PERMS,
      registered: true,
      rpcData: { manual_check_in: [{ outcome: 'email_mismatch', attendance_id: null }] },
    });
    await renderRouter(routes, {
      initialUrl: `/events/${EVENT_ID}/manual-check-in?reason=location_off`,
    });
    await fireEvent.changeText(await screen.findByLabelText('Full name'), 'Ana Student');
    await fireEvent.changeText(screen.getByLabelText('Class year'), '2028');
    await fireEvent.press(screen.getByText('Send for review'));
    expect(await screen.findByText(/same school email/)).toBeTruthy();
  });

  it('University Admins review manual check-ins; the reject needs a reason', async () => {
    const pendingRow = {
      attendance_id: 'att-9',
      event_id: EVENT_ID,
      event_title: 'Hoops Night',
      event_starts_at: inDays(0, 0.1),
      user_id: 'ana',
      display_name: 'Ana Student',
      account_type: 'student',
      account_email: 'ana.s@csu.edu',
      full_name: 'Ana Student',
      class_year: 2028,
      student_email: 'ana.s@csu.edu',
      reason: 'no_gps_signal',
      checked_in_at: new Date().toISOString(),
    };
    setup({
      me: adam,
      perms: ADMIN_PERMS,
      rpcData: { list_pending_manual_attendance: [pendingRow] },
    });
    await renderRouter(routes, { initialUrl: '/review-manual-check-ins' });
    expect(await screen.findByText('Hoops Night')).toBeTruthy();
    expect(screen.getByText('Unverified: no location')).toBeTruthy();
    expect(screen.getByText('Ana Student, class of 2028')).toBeTruthy();

    await fireEvent.press(screen.getByText('Reject'));
    expect(screen.getByText(/Add a short reason/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('review_manual_attendance', expect.anything());

    await fireEvent.changeText(
      screen.getByLabelText(/Reason \(required to reject/),
      'Not at the event',
    );
    await fireEvent.press(screen.getByText('Reject'));
    expect(rpc).toHaveBeenCalledWith('review_manual_attendance', {
      p_attendance_id: 'att-9',
      p_approve: false,
      p_note: 'Not at the event',
    });
  });

  it('hosts and members can’t open the manual review screen', async () => {
    setup({ me: fay, perms: HOST_PERMS });
    await renderRouter(routes, { initialUrl: '/review-manual-check-ins' });
    expect(
      await screen.findByText('Only University Admins can review manual check-ins.'),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('list_pending_manual_attendance', expect.anything());
  });

  it('only University Admins see the review link on Profile', async () => {
    setup({ me: adam, perms: ADMIN_PERMS });
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByText('Review manual check-ins')).toBeTruthy();
  });

  it('hosts don’t see the review link on Profile', async () => {
    setup({ me: fay, perms: HOST_PERMS });
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByText('Attendance history')).toBeTruthy();
    expect(screen.queryByText('Review manual check-ins')).toBeNull();
  });

  it('hosts set the check-in area from their location', async () => {
    setup({ me: fay, perms: HOST_PERMS, geofence: false });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('Set check-in area'));
    await fireEvent.press(await screen.findByText('Use my current location'));
    expect(await screen.findByTestId('location-pin-picker-marker')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('200 m'));
    await fireEvent.press(screen.getByText('Save check-in area'));
    expect(mockDb.current?.writes).toContainEqual(
      expect.objectContaining({
        table: 'event_geofences',
        op: 'insert',
        values: {
          event_id: EVENT_ID,
          latitude: 39.7101,
          longitude: -83.8801,
          radius_m: 200,
          opens_minutes_before: 15,
        },
      }),
    );
  });

  it('students can’t open the check-in area screen', async () => {
    setup({ me: ana, perms: MEMBER_PERMS });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/check-in-area` });
    expect(await screen.findByText('Hosts only')).toBeTruthy();
  });

  it('hosts see who checked in', async () => {
    setup({
      me: fay,
      perms: HOST_PERMS,
      attendance: [
        attendanceRow({ attendee: { id: 'ana', display_name: 'Ana Student', avatar_path: null } }),
      ],
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('View attendance'));
    expect(await screen.findByText('Ana Student')).toBeTruthy();
    expect(screen.getByText(/1 checked in/)).toBeTruthy();
    expect(screen.queryByText('Remove check-in…')).toBeNull();
  });

  it('University Admins can remove a check-in with a reason', async () => {
    setup({
      me: adam,
      perms: [...HOST_PERMS, 'events.manage_any', 'attendance.view_university', 'roles.manage'],
      attendance: [
        attendanceRow({ attendee: { id: 'ana', display_name: 'Ana Student', avatar_path: null } }),
      ],
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/attendance` });
    await fireEvent.press(await screen.findByText('Remove check-in…'));
    await fireEvent.changeText(
      screen.getByLabelText('Reason (shared with the member)'),
      'Checked in for a friend',
    );
    await fireEvent.press(screen.getByText('Remove check-in'));
    expect(rpc).toHaveBeenCalledWith('revoke_attendance', {
      p_attendance_id: 'att-1',
      p_reason: 'Checked in for a friend',
    });
  });

  it('University Admins can restore a removed check-in and see the correction history', async () => {
    setup({
      me: adam,
      perms: [...ADMIN_PERMS, 'audit_log.view'],
      attendance: [
        attendanceRow({
          status: 'revoked',
          revoke_reason: 'Wrong event',
          attendee: { id: 'ana', display_name: 'Ana Student', avatar_path: null },
        }),
      ],
      rpcData: {
        attendance_corrections: [
          {
            id: 4,
            action: 'attendance.revoked',
            actor_name: 'Adam Admin',
            member_name: 'Ana Student',
            reason: 'Wrong event',
            created_at: new Date().toISOString(),
          },
        ],
      },
    });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}/attendance` });
    expect(await screen.findByText(/removed Ana Student by Adam Admin/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Restore check-in…'));
    await fireEvent.changeText(
      screen.getByLabelText('Reason (shared with the member)'),
      'Removed by mistake',
    );
    await fireEvent.press(screen.getByText('Restore check-in'));
    expect(rpc).toHaveBeenCalledWith('reinstate_attendance', {
      p_attendance_id: 'att-1',
      p_reason: 'Removed by mistake',
    });
  });

  it('lists your attendance history from Profile', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, attendance: [attendanceRow({ event: event() })] });
    await renderRouter(routes, { initialUrl: '/profile' });
    await fireEvent.press(await screen.findByText('Attendance history'));
    expect(await screen.findByText('1 event attended')).toBeTruthy();
    expect(screen.getByText('Hoops Night')).toBeTruthy();
    expect(screen.getByText('Verified')).toBeTruthy();
  });
});
