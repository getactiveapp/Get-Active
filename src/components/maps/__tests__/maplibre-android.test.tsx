import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render } from '@testing-library/react-native';
import { createRef } from 'react';

import {
  OPENFREEMAP_ATTRIBUTION,
  OPENFREEMAP_STYLES,
  activeMapEngine,
  circlePolygonGeoJSON,
  mapEngineForPlatform,
  mapLibreStyleForScheme,
  nativeMapProvider,
  regionForPoint,
  regionToLngLatBounds,
  regionToZoom,
} from '@/components/maps';
import { NativeMap as AndroidNativeMap } from '@/components/maps/native-map.android';
import type { NativeMapRef } from '@/components/maps/native-map.types';

describe('Platform map provider split & OpenFreeMap tile config', () => {
  it('routes Android to MapLibre and iOS to Apple Maps with no Google Maps provider', () => {
    expect(mapEngineForPlatform('android')).toBe('maplibre');
    expect(mapEngineForPlatform('ios')).toBe('apple');
    expect(activeMapEngine('android')).toBe('maplibre');
    expect(activeMapEngine('ios')).toBe('apple');
    expect(nativeMapProvider()).toBeUndefined();
  });

  it('uses free, keyless OpenFreeMap styles for light and dark mode (never tile.openstreetmap.org)', () => {
    expect(OPENFREEMAP_STYLES.light).toBe('https://tiles.openfreemap.org/styles/liberty');
    expect(OPENFREEMAP_STYLES.dark).toBe('https://tiles.openfreemap.org/styles/dark');
    expect(mapLibreStyleForScheme('light')).toBe(OPENFREEMAP_STYLES.light);
    expect(mapLibreStyleForScheme('dark')).toBe(OPENFREEMAP_STYLES.dark);

    for (const url of Object.values(OPENFREEMAP_STYLES)) {
      expect(url).not.toContain('tile.openstreetmap.org');
      expect(url).not.toContain('key=');
      expect(url).not.toContain('googleapis.com');
    }

    expect(OPENFREEMAP_ATTRIBUTION).toContain('OpenMapTiles');
    expect(OPENFREEMAP_ATTRIBUTION).toContain('OpenStreetMap');
  });

  it('converts regions to MapLibre bounds, zoom, and closed GeoJSON circle polygons', () => {
    const region = regionForPoint({ latitude: 39.716727, longitude: -83.879095 }, 200);
    const [west, south, east, north] = regionToLngLatBounds(region);
    expect(west).toBeLessThan(-83.879095);
    expect(east).toBeGreaterThan(-83.879095);
    expect(south).toBeLessThan(39.716727);
    expect(north).toBeGreaterThan(39.716727);

    const zoom = regionToZoom(region);
    expect(zoom).toBeGreaterThanOrEqual(1);
    expect(zoom).toBeLessThanOrEqual(18);

    const poly = circlePolygonGeoJSON({ latitude: 39.716727, longitude: -83.879095 }, 2000, 32);
    expect(poly.type).toBe('Feature');
    expect(poly.geometry.type).toBe('Polygon');
    const ring = poly.geometry.coordinates[0] ?? [];
    expect(ring).toHaveLength(33);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });
});

describe('Android NativeMap (MapLibre)', () => {
  const campus = { latitude: 39.716727, longitude: -83.879095 };
  const initialRegion = regionForPoint(campus, 400);

  it('renders OpenFreeMap light & dark styles with attribution, circles, and markers', async () => {
    const onMarkerPress = jest.fn();
    const { getByTestId, getByText, rerender } = await render(
      <AndroidNativeMap
        testID="android-map"
        initialRegion={initialRegion}
        scheme="light"
        circles={[
          {
            id: 'boundary',
            testID: 'android-boundary-circle',
            center: campus,
            radiusM: 2000,
            strokeColor: '#999999',
            fillColor: 'rgba(128, 128, 136, 0.08)',
          },
        ]}
        markers={[
          {
            id: 'school-1',
            testID: 'android-school-marker',
            coordinate: campus,
            color: '#EC261C',
            onPress: onMarkerPress,
          },
        ]}
      />,
    );

    const mapEl = getByTestId('android-map');
    expect(mapEl.props.mapStyle).toBe(OPENFREEMAP_STYLES.light);
    expect(mapEl.props.attribution).toBe(true);
    expect(getByTestId('android-boundary-circle')).toBeTruthy();
    expect(getByTestId('android-school-marker')).toBeTruthy();
    expect(getByText(OPENFREEMAP_ATTRIBUTION)).toBeTruthy();

    await fireEvent(getByTestId('mock-maplibre-marker-school-1'), 'press');
    expect(onMarkerPress).toHaveBeenCalledTimes(1);

    await rerender(
      <AndroidNativeMap
        testID="android-map"
        initialRegion={initialRegion}
        scheme="dark"
        markers={[]}
      />,
    );
    expect(getByTestId('android-map').props.mapStyle).toBe(OPENFREEMAP_STYLES.dark);
  });

  it('handles map tap, draggable pin drop, and imperative animateToRegion', async () => {
    const onPress = jest.fn();
    const onDragEnd = jest.fn();
    const ref = createRef<NativeMapRef>();

    const { getByTestId } = await render(
      <AndroidNativeMap
        ref={ref}
        testID="android-picker-map"
        initialRegion={initialRegion}
        scheme="light"
        onPress={onPress}
        markers={[
          {
            id: 'picked-pin',
            testID: 'android-draggable-pin',
            coordinate: campus,
            color: '#EC261C',
            draggable: true,
            onDragEnd,
          },
        ]}
      />,
    );

    await fireEvent(getByTestId('android-picker-map'), 'press', {
      nativeEvent: { lngLat: [-83.8785, 39.7172] },
    });
    expect(onPress).toHaveBeenCalledWith({ latitude: 39.7172, longitude: -83.8785 });

    await fireEvent(getByTestId('mock-maplibre-annotation-picked-pin'), 'dragEnd', {
      nativeEvent: { lngLat: [-83.8799, 39.7161] },
    });
    expect(onDragEnd).toHaveBeenCalledWith({ latitude: 39.7161, longitude: -83.8799 });

    expect(() => ref.current?.animateToRegion(initialRegion, 250)).not.toThrow();
  });
});

describe('app.config.ts Android MapLibre & push wiring', () => {
  it('registers @maplibre/maplibre-react-native, strips Android Google Maps key, and wires production googleServicesFile', () => {
    const origVariant = process.env.APP_VARIANT;
    const origGs = process.env.GOOGLE_SERVICES_JSON;
    const origGmKey = process.env.EXPO_PUBLIC_ANDROID_GOOGLE_MAPS_API_KEY;
    const origSupa = process.env.EXPO_PUBLIC_SUPABASE_URL;

    try {
      process.env.APP_VARIANT = 'production';
      process.env.GOOGLE_SERVICES_JSON = '/tmp/google-services.json';
      process.env.EXPO_PUBLIC_ANDROID_GOOGLE_MAPS_API_KEY = 'should-not-be-used';
      delete process.env.EXPO_PUBLIC_SUPABASE_URL;

      jest.resetModules();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const buildConfig = require('../../../../app.config').default;
      const cfg = buildConfig({ config: {} });

      expect(cfg.plugins).toContain('@maplibre/maplibre-react-native');
      expect(cfg.plugins).toContain('react-native-maps');
      expect(JSON.stringify(cfg)).not.toContain('should-not-be-used');
      expect(cfg.android.googleServicesFile).toBe('/tmp/google-services.json');
    } finally {
      if (origVariant === undefined) delete process.env.APP_VARIANT;
      else process.env.APP_VARIANT = origVariant;
      if (origGs === undefined) delete process.env.GOOGLE_SERVICES_JSON;
      else process.env.GOOGLE_SERVICES_JSON = origGs;
      if (origGmKey === undefined) delete process.env.EXPO_PUBLIC_ANDROID_GOOGLE_MAPS_API_KEY;
      else process.env.EXPO_PUBLIC_ANDROID_GOOGLE_MAPS_API_KEY = origGmKey;
      if (origSupa === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = origSupa;
      jest.resetModules();
    }
  });
});
