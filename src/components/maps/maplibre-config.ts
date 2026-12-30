import type { Feature, Polygon } from 'geojson';

export interface MapPoint {
  latitude: number;
  longitude: number;
}

export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export type MapEngine = 'apple' | 'maplibre';

/**
 * Free, keyless OpenFreeMap vector styles (MIT-licensed, commercial use permitted, no API key or
 * billing card required). Map data © OpenStreetMap contributors, schema © OpenMapTiles.
 *
 * Never use tile.openstreetmap.org directly — OSM's tile usage policy forbids direct app traffic.
 */
export const OPENFREEMAP_STYLES = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
} as const;

export const OPENFREEMAP_ATTRIBUTION = 'OpenFreeMap © OpenMapTiles · Data from OpenStreetMap';

/** Select the OpenFreeMap style URL matching the app's light/dark theme. */
export function mapLibreStyleForScheme(scheme: 'light' | 'dark'): string {
  return scheme === 'dark' ? OPENFREEMAP_STYLES.dark : OPENFREEMAP_STYLES.light;
}

/**
 * Map rendering engine by platform:
 * - iOS: native Apple Maps via react-native-maps ($0, no API key)
 * - Android: MapLibre Native with OpenFreeMap vector tiles ($0, no API key, no Google Maps SDK)
 */
export function mapEngineForPlatform(os: string): MapEngine {
  return os === 'android' ? 'maplibre' : 'apple';
}

/** Convert a react-native-maps style Region into GeoJSON/MapLibre [west, south, east, north] bounds. */
export function regionToLngLatBounds(region: MapRegion): [number, number, number, number] {
  const halfLat = Math.max(region.latitudeDelta, 0.0005) / 2;
  const halfLng = Math.max(region.longitudeDelta, 0.0005) / 2;
  const west = Math.max(-180, region.longitude - halfLng);
  const south = Math.max(-85, region.latitude - halfLat);
  const east = Math.min(180, region.longitude + halfLng);
  const north = Math.min(85, region.latitude + halfLat);
  return [west, south, east, north];
}

/** Approximate a MapLibre zoom level matching a Region's span. */
export function regionToZoom(region: MapRegion): number {
  const span = Math.max(region.longitudeDelta, region.latitudeDelta, 0.0005);
  const zoom = Math.log2(360 / span) - 0.5;
  return Math.min(Math.max(zoom, 1), 18);
}

const EARTH_RADIUS_M = 6_371_000;

/**
 * Build a geodesic circle Polygon Feature in GeoJSON [longitude, latitude] order for rendering
 * campus boundary rings and check-in / meetup radius overlays in MapLibre.
 */
export function circlePolygonGeoJSON(
  center: MapPoint,
  radiusM: number,
  steps = 64,
): Feature<Polygon> {
  const safeSteps = Math.max(12, Math.floor(steps));
  const safeRadius = Math.max(0, radiusM);
  const latRad = (center.latitude * Math.PI) / 180;
  const dLat = (safeRadius / EARTH_RADIUS_M) * (180 / Math.PI);
  const cosLat = Math.max(0.01, Math.cos(latRad));
  const dLng = dLat / cosLat;

  const ring: [number, number][] = [];
  for (let i = 0; i <= safeSteps; i++) {
    const theta = (i / safeSteps) * Math.PI * 2;
    const lng = center.longitude + dLng * Math.cos(theta);
    const lat = center.latitude + dLat * Math.sin(theta);
    ring.push([lng, lat]);
  }

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
  };
}
