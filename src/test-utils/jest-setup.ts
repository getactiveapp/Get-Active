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

jest.mock('react-native-maps', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native');

  const MapView = React.forwardRef(function MockMapView(
    props: Record<string, unknown>,
    ref: React.Ref<unknown>,
  ) {
    React.useImperativeHandle(ref, () => ({
      animateToRegion: jest.fn(),
      fitToCoordinates: jest.fn(),
    }));
    return React.createElement(View, { testID: props.testID ?? 'mock-map-view', ...props });
  });

  function Marker(props: Record<string, unknown>) {
    return React.createElement(View, { testID: props.testID ?? 'mock-map-marker', ...props });
  }

  function Circle(props: Record<string, unknown>) {
    return React.createElement(View, { testID: props.testID ?? 'mock-map-circle', ...props });
  }

  function Callout(props: Record<string, unknown>) {
    return React.createElement(View, { testID: props.testID ?? 'mock-map-callout', ...props });
  }

  return {
    __esModule: true,
    default: MapView,
    Marker,
    Circle,
    Callout,
    PROVIDER_GOOGLE: 'google',
    PROVIDER_DEFAULT: null,
  };
});
