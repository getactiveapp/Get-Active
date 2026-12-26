import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { ensurePushPermissionAndRegister, syncAppBadgeCount } from '../device';

const mockGetPermissionsAsync =
  jest.fn<() => Promise<{ granted: boolean; canAskAgain: boolean }>>();
const mockRequestPermissionsAsync =
  jest.fn<() => Promise<{ granted: boolean; canAskAgain: boolean }>>();
const mockGetExpoPushTokenAsync = jest.fn<() => Promise<{ data: string }>>();
const mockSetBadgeCountAsync = jest.fn<(count: number) => Promise<boolean>>();
const mockSetNotificationChannelAsync = jest.fn<() => Promise<unknown>>();

jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  getPermissionsAsync: () => mockGetPermissionsAsync(),
  requestPermissionsAsync: () => mockRequestPermissionsAsync(),
  getExpoPushTokenAsync: () => mockGetExpoPushTokenAsync(),
  setBadgeCountAsync: (count: number) => mockSetBadgeCountAsync(count),
  setNotificationChannelAsync: () => mockSetNotificationChannelAsync(),
}));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: { extra: { eas: { projectId: 'b543ee04-4e02-48e7-932b-9fdde5c03d52' } } },
  },
}));

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: (key: string) => Promise.resolve(mockStore.get(key) ?? null),
  setItemAsync: (key: string, value: string) => {
    mockStore.set(key, value);
    return Promise.resolve();
  },
  deleteItemAsync: (key: string) => {
    mockStore.delete(key);
    return Promise.resolve();
  },
}));

const mockLoadPushSettings = jest.fn<() => Promise<{ push_enabled: boolean }>>();
const mockRegisterPushToken =
  jest.fn<(token: string, platform: 'ios' | 'android') => Promise<void>>();
const mockUnregisterPushToken = jest.fn<(token: string) => Promise<void>>();

jest.mock('../api', () => ({
  loadPushSettings: () => mockLoadPushSettings(),
  registerPushToken: (token: string, platform: 'ios' | 'android') =>
    mockRegisterPushToken(token, platform),
  unregisterPushToken: (token: string) => mockUnregisterPushToken(token),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  mockLoadPushSettings.mockResolvedValue({ push_enabled: true });
  mockGetExpoPushTokenAsync.mockResolvedValue({ data: 'ExponentPushToken[abc123456789]' });
  mockRegisterPushToken.mockResolvedValue();
  mockSetBadgeCountAsync.mockResolvedValue(true);
});

describe('ensurePushPermissionAndRegister', () => {
  it('prompts once for a verified user and registers token when granted', async () => {
    mockGetPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    mockRequestPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });

    const state = await ensurePushPermissionAndRegister('user-1');

    expect(state).toBe('on');
    expect(mockRequestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockRegisterPushToken).toHaveBeenCalledWith('ExponentPushToken[abc123456789]', 'ios');
  });

  it('does not re-prompt a user who already saw the automatic prompt', async () => {
    mockGetPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    mockRequestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });

    const first = await ensurePushPermissionAndRegister('user-2');
    const second = await ensurePushPermissionAndRegister('user-2');

    expect(first).toBe('off');
    expect(second).toBe('off');
    expect(mockRequestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
  });

  it('respects push_enabled = false in Notification Settings', async () => {
    mockLoadPushSettings.mockResolvedValue({ push_enabled: false });

    const state = await ensurePushPermissionAndRegister('user-3');

    expect(state).toBe('off');
    expect(mockRequestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
  });
});

describe('syncAppBadgeCount', () => {
  it('syncs non-negative integer counts to the OS badge', async () => {
    await syncAppBadgeCount(7);
    await syncAppBadgeCount(-2);

    expect(mockSetBadgeCountAsync).toHaveBeenNthCalledWith(1, 7);
    expect(mockSetBadgeCountAsync).toHaveBeenNthCalledWith(2, 0);
  });
});
