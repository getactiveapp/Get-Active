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
};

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
const ALUMNI_PERMS = ['events.view', 'events.register'];
const EVENT_ID = event().id;
const fence = {
  event_id: EVENT_ID,
  university_id: CSU,
  latitude: 39.71,
  longitude: -83.88,
  radius_m: 100,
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

  it('keeps I’m Here off outside the area and explains the distance', async () => {
    mockLocation.fix = { latitude: 39.713, longitude: -83.88, accuracy: 8 };
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/You’re about 334 m away/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'I’m Here' }).props.accessibilityState?.disabled,
    ).toBe(true);
  });

  it('waits for a precise fix when GPS is poor', async () => {
    mockLocation.fix = { latitude: 39.71, longitude: -83.88, accuracy: 400 };
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/Waiting for a more precise GPS signal/)).toBeTruthy();
  });

  it('says so when the phone can’t provide a location, with Try again', async () => {
    mockLocation.watchFails = true;
    setup({ me: ana, perms: MEMBER_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText(/couldn’t read your location on this phone/)).toBeTruthy();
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

  it('alumni (no attendance.check_in) don’t get I’m Here', async () => {
    setup({ me: al, perms: ALUMNI_PERMS, registered: true });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    expect(await screen.findByText('Hoops Night')).toBeTruthy();
    expect(screen.queryByText('I’m Here')).toBeNull();
  });

  it('hosts set the check-in area from their location', async () => {
    setup({ me: fay, perms: HOST_PERMS, geofence: false });
    await renderRouter(routes, { initialUrl: `/events/${EVENT_ID}` });
    await fireEvent.press(await screen.findByText('Set check-in area'));
    await fireEvent.press(await screen.findByText('Use my current location'));
    expect(await screen.findByText(/39\.71010, -83\.88010/)).toBeTruthy();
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

  it('lists your attendance history from Profile', async () => {
    setup({ me: ana, perms: MEMBER_PERMS, attendance: [attendanceRow({ event: event() })] });
    await renderRouter(routes, { initialUrl: '/profile' });
    await fireEvent.press(await screen.findByText('Attendance history'));
    expect(await screen.findByText('1 event attended')).toBeTruthy();
    expect(screen.getByText('Hoops Night')).toBeTruthy();
    expect(screen.getByText('Verified')).toBeTruthy();
  });
});
