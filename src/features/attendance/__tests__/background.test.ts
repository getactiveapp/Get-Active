import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { disableAutoCheckIn, enableAutoCheckIn, syncAutoCheckIn } from '../auto-check-in';
import { isAutoCheckInEnabled } from '../auto-check-in-preference';
import { GEOFENCE_TASK, handleArrival, MIN_REGION_RADIUS_M, regionsFor } from '../background';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: (k: string) => Promise.resolve(mockStore.get(k) ?? null),
  setItemAsync: (k: string, v: string) => {
    mockStore.set(k, v);
    return Promise.resolve();
  },
  deleteItemAsync: (k: string) => {
    mockStore.delete(k);
    return Promise.resolve();
  },
}));

jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));

const mockStart = jest.fn<(task: string, regions: unknown[]) => Promise<void>>();
const mockStop = jest.fn<(task: string) => Promise<void>>();
let mockStarted = false;
jest.mock('expo-location', () => ({
  GeofencingEventType: { Enter: 1, Exit: 2 },
  startGeofencingAsync: (task: string, regions: unknown[]) => mockStart(task, regions),
  stopGeofencingAsync: (task: string) => mockStop(task),
  hasStartedGeofencingAsync: () => Promise.resolve(mockStarted),
}));

let mockSession: { user: { id: string } } | null = { user: { id: 'ana' } };
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: () => Promise.resolve({ data: { session: mockSession } }) } },
}));

const mockCheckIn = jest.fn<(...a: unknown[]) => Promise<{ outcome: string }>>();
const mockTargets = jest.fn<(userId: string) => Promise<unknown[]>>();
jest.mock('../api', () => ({
  checkIn: (...a: unknown[]) => mockCheckIn(...a),
  listAutoCheckInTargets: (userId: string) => mockTargets(userId),
}));

let mockBackground: 'granted' | 'denied' | 'undetermined' = 'granted';
let mockForeground: 'granted' | 'denied' = 'granted';
let mockFix: object | null = { latitude: 1, longitude: 2, accuracy: 9, mocked: false };
jest.mock('../location', () => ({
  backgroundAccess: () => Promise.resolve({ access: mockBackground, canAskAgain: true }),
  requestBackgroundAccess: () => Promise.resolve(mockBackground),
  locationAccess: () => Promise.resolve({ access: mockForeground, canAskAgain: true }),
  requestLocationAccess: () => Promise.resolve(mockForeground),
  currentFix: () => (mockFix ? Promise.resolve(mockFix) : Promise.reject(new Error('no location'))),
}));

const target = (id: string, radiusM: number) => ({
  eventId: id,
  latitude: 39.71,
  longitude: -83.88,
  radiusM,
  startsAt: '2026-12-08T00:00:00Z',
});

beforeEach(() => {
  mockStore.clear();
  mockStart.mockReset().mockResolvedValue(undefined);
  mockStop.mockReset().mockResolvedValue(undefined);
  mockCheckIn.mockReset().mockResolvedValue({ outcome: 'verified' });
  mockTargets.mockReset().mockResolvedValue([target('e1', 50)]);
  mockStarted = true;
  mockSession = { user: { id: 'ana' } };
  mockBackground = 'granted';
  mockForeground = 'granted';
  mockFix = { latitude: 1, longitude: 2, accuracy: 9, mocked: false };
});

describe('background check-in areas', () => {
  it('registers the geofencing task at module scope', () => {
    const { defineTask } = jest.requireMock<{ defineTask: jest.Mock }>('expo-task-manager');
    expect(defineTask).toHaveBeenCalledWith(GEOFENCE_TASK, expect.any(Function));
  });

  it('watches at least 100 m (phones can’t monitor smaller) and caps at 20 areas', () => {
    const [small] = regionsFor([target('e1', 50)]);
    expect(small).toMatchObject({
      identifier: 'e1',
      radius: MIN_REGION_RADIUS_M,
      notifyOnEnter: true,
    });
    expect(regionsFor([target('e2', 400)])[0]?.radius).toBe(400);
    expect(regionsFor(Array.from({ length: 25 }, (_, i) => target(`e${i}`, 50)))).toHaveLength(20);
  });
});

describe('arrival check-in', () => {
  it('sends a fresh fix to the same server check, marked background', async () => {
    await enableAutoCheckIn('ana');
    expect(await handleArrival('e1')).toBe('verified');
    expect(mockCheckIn).toHaveBeenCalledWith(
      'e1',
      expect.objectContaining({ accuracy: 9 }),
      'background',
    );
  });

  it('does nothing when signed out, switched off, or "Always" was taken away', async () => {
    await enableAutoCheckIn('ana');
    mockSession = null;
    expect(await handleArrival('e1')).toBe('signed_out');
    mockSession = { user: { id: 'ana' } };
    mockBackground = 'denied';
    expect(await handleArrival('e1')).toBe('no_permission');
    mockBackground = 'granted';
    await disableAutoCheckIn('ana');
    expect(await handleArrival('e1')).toBe('disabled');
    expect(mockCheckIn).not.toHaveBeenCalled();
  });

  it('only acts for the person who turned it on', async () => {
    await enableAutoCheckIn('ana');
    mockSession = { user: { id: 'someone-else' } };
    expect(await handleArrival('e1')).toBe('disabled');
  });

  it('retries while walking in, and reports what the server finally said', async () => {
    await enableAutoCheckIn('ana');
    mockCheckIn
      .mockResolvedValueOnce({ outcome: 'outside_area' })
      .mockResolvedValueOnce({ outcome: 'verified' });
    expect(await handleArrival('e1', { retryDelaysMs: [0, 0] })).toBe('verified');
    expect(mockCheckIn).toHaveBeenCalledTimes(2);
  });

  it('gives up after the retries and keeps watching when still outside', async () => {
    await enableAutoCheckIn('ana');
    mockStart.mockClear();
    mockCheckIn.mockResolvedValue({ outcome: 'outside_area' });
    expect(await handleArrival('e1', { retryDelaysMs: [0, 0] })).toBe('outside_area');
    expect(mockCheckIn).toHaveBeenCalledTimes(3);
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('does not retry a final answer, and refreshes the watched areas', async () => {
    await enableAutoCheckIn('ana');
    mockStart.mockClear();
    mockCheckIn.mockResolvedValue({ outcome: 'window_closed' });
    expect(await handleArrival('e1', { retryDelaysMs: [0, 0] })).toBe('window_closed');
    expect(mockCheckIn).toHaveBeenCalledTimes(1);
    expect(mockTargets).toHaveBeenCalled();
    expect(mockStart).toHaveBeenCalled();
  });

  it('reports no location when the phone gives none', async () => {
    await enableAutoCheckIn('ana');
    mockFix = null;
    expect(await handleArrival('e1', { retryDelaysMs: [0] })).toBe('no_location');
    expect(mockCheckIn).not.toHaveBeenCalled();
  });
});

describe('turning automatic check-in on and off', () => {
  it('needs both "While Using" and "Always" before it turns on', async () => {
    mockForeground = 'denied';
    expect(await enableAutoCheckIn('ana')).toBe('foreground_denied');
    mockForeground = 'granted';
    mockBackground = 'denied';
    expect(await enableAutoCheckIn('ana')).toBe('background_denied');
    expect(await isAutoCheckInEnabled('ana')).toBe(false);
    expect(mockStart).not.toHaveBeenCalled();

    mockBackground = 'granted';
    expect(await enableAutoCheckIn('ana')).toBe('enabled');
    expect(await isAutoCheckInEnabled('ana')).toBe(true);
    expect(mockStart).toHaveBeenCalledWith(GEOFENCE_TASK, [
      expect.objectContaining({ identifier: 'e1' }),
    ]);
  });

  it('stops watching when switched off, signed out, or Always is revoked', async () => {
    await enableAutoCheckIn('ana');
    mockStop.mockClear();
    await disableAutoCheckIn('ana');
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(await isAutoCheckInEnabled('ana')).toBe(false);

    await enableAutoCheckIn('ana');
    expect(await syncAutoCheckIn(null)).toEqual({ kind: 'off' });
    mockBackground = 'denied';
    expect(await syncAutoCheckIn('ana')).toEqual({ kind: 'needs_permission' });
    expect(mockStop).toHaveBeenCalledTimes(3);
  });

  it('syncs the events they are going to, and stops when there are none', async () => {
    await enableAutoCheckIn('ana');
    expect(await syncAutoCheckIn('ana')).toEqual({ kind: 'on', watching: 1 });
    mockTargets.mockResolvedValue([]);
    mockStop.mockClear();
    expect(await syncAutoCheckIn('ana')).toEqual({ kind: 'on', watching: 0 });
    expect(mockStop).toHaveBeenCalledTimes(1);
  });
});
