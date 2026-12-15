/**
 * Test-only: expo-notifications needs native modules that Jest doesn't have. Component tests get
 * a phone that hasn't allowed notifications yet; nothing is ever sent from tests.
 */
import { jest } from '@jest/globals';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  setNotificationHandler: () => undefined,
  setNotificationChannelAsync: () => Promise.resolve(null),
  getPermissionsAsync: () =>
    Promise.resolve({ granted: false, canAskAgain: true, status: 'undetermined' }),
  requestPermissionsAsync: () =>
    Promise.resolve({ granted: false, canAskAgain: true, status: 'undetermined' }),
  getExpoPushTokenAsync: () => Promise.reject(new Error('No push in tests')),
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: () => undefined,
  addNotificationResponseReceivedListener: () => ({ remove: () => undefined }),
}));
