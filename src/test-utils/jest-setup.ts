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

jest.mock('@maplibre/maplibre-react-native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native');

  const Map = React.forwardRef(function MockMapLibreMap(
    props: Record<string, unknown>,
    ref: React.Ref<unknown>,
  ) {
    React.useImperativeHandle(ref, () => ({
      getCenter: jest.fn(async () => [-83.879095, 39.716727]),
      getZoom: jest.fn(async () => 14),
    }));
    return React.createElement(View, { testID: props.testID ?? 'mock-maplibre-map', ...props });
  });

  const Camera = React.forwardRef(function MockMapLibreCamera(
    props: Record<string, unknown>,
    ref: React.Ref<unknown>,
  ) {
    React.useImperativeHandle(ref, () => ({
      setStop: jest.fn(async () => undefined),
      jumpTo: jest.fn(async () => undefined),
      easeTo: jest.fn(async () => undefined),
      flyTo: jest.fn(async () => undefined),
      fitBounds: jest.fn(async () => undefined),
    }));
    return React.createElement(View, { testID: props.testID ?? 'mock-maplibre-camera', ...props });
  });

  function Marker(props: Record<string, unknown>) {
    return React.createElement(View, {
      testID: props.testID ?? `mock-maplibre-marker-${String(props.id ?? 'default')}`,
      ...props,
    });
  }

  function ViewAnnotation(props: Record<string, unknown>) {
    return React.createElement(View, {
      testID: props.testID ?? `mock-maplibre-annotation-${String(props.id ?? 'default')}`,
      ...props,
    });
  }

  function GeoJSONSource(props: Record<string, unknown>) {
    return React.createElement(View, {
      testID: props.testID ?? `mock-maplibre-source-${String(props.id ?? 'default')}`,
      ...props,
    });
  }

  function Layer(props: Record<string, unknown>) {
    return React.createElement(View, {
      testID: props.testID ?? `mock-maplibre-layer-${String(props.id ?? 'default')}`,
      ...props,
    });
  }

  return {
    __esModule: true,
    Map,
    Camera,
    Marker,
    ViewAnnotation,
    GeoJSONSource,
    Layer,
  };
});

/**
 * Test-only: expo-audio needs native modules that Jest doesn't have. Previews "play" silently;
 * tests check the play/pause controls, not real sound.
 */
jest.mock('expo-audio', () => {
  const players = new Map<unknown, { playing: boolean }>();
  const playerFor = (key: unknown) => {
    let p = players.get(key);
    if (!p) {
      const state = { playing: false };
      p = state;
      players.set(key, state);
    }
    const state = p;
    return {
      get playing() {
        return state.playing;
      },
      play: () => {
        state.playing = true;
      },
      pause: () => {
        state.playing = false;
      },
      seekTo: () => Promise.resolve(),
      remove: () => undefined,
    };
  };
  return {
    useAudioPlayer: (source: unknown) =>
      playerFor(source && typeof source === 'object' ? (source as { uri?: string }).uri : source),
    useAudioPlayerStatus: (player: { playing: boolean }) => ({
      playing: player.playing,
      isBuffering: false,
      didJustFinish: false,
      currentTime: 0,
      duration: 30,
    }),
    setAudioModeAsync: () => Promise.resolve(),
  };
});
