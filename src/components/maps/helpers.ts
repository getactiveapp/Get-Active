import { Linking, Platform } from 'react-native';
import { PROVIDER_GOOGLE, type Region } from 'react-native-maps';

export interface MapPoint {
  latitude: number;
  longitude: number;
}

/** Central State University, Wilberforce OH — fallback center when a campus has no saved pin yet. */
export const DEFAULT_CAMPUS_POINT: MapPoint = {
  latitude: 39.716727,
  longitude: -83.879095,
};

/**
 * Native map provider:
 * - iOS: undefined -> free native Apple Maps (no API key required)
 * - Android: PROVIDER_GOOGLE -> free native Google Maps SDK for Android
 */
export function nativeMapProvider() {
  return Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;
}

/** Compute a map region framing a single pin (and optional radius circle in metres). */
export function regionForPoint(point: MapPoint, radiusM?: number | null): Region {
  if (radiusM && radiusM > 0) {
    // Frame roughly 3.2x the radius across the viewport with comfortable minimum zoom
    const spanMeters = Math.max(radiusM * 3.4, 280);
    const latDelta = Math.min(Math.max(spanMeters / 111_320, 0.0025), 0.5);
    const cosLat = Math.max(0.2, Math.cos((point.latitude * Math.PI) / 180));
    const lngDelta = Math.min(Math.max(latDelta / cosLat, 0.0025), 0.5);
    return {
      latitude: point.latitude,
      longitude: point.longitude,
      latitudeDelta: latDelta,
      longitudeDelta: lngDelta,
    };
  }
  return {
    latitude: point.latitude,
    longitude: point.longitude,
    latitudeDelta: 0.006,
    longitudeDelta: 0.006,
  };
}

/** Compute a map region framing multiple points (e.g. Next Door schools or campus events). */
export function regionForPoints(
  points: readonly MapPoint[],
  fallback: MapPoint = DEFAULT_CAMPUS_POINT,
): Region {
  if (points.length === 0) {
    return {
      latitude: fallback.latitude,
      longitude: fallback.longitude,
      latitudeDelta: 0.08,
      longitudeDelta: 0.08,
    };
  }
  const first = points[0];
  if (!first) {
    return {
      latitude: fallback.latitude,
      longitude: fallback.longitude,
      latitudeDelta: 0.08,
      longitudeDelta: 0.08,
    };
  }
  if (points.length === 1) {
    return {
      latitude: first.latitude,
      longitude: first.longitude,
      latitudeDelta: 0.04,
      longitudeDelta: 0.04,
    };
  }
  let minLat = first.latitude;
  let maxLat = first.latitude;
  let minLng = first.longitude;
  let maxLng = first.longitude;
  for (const p of points) {
    if (p.latitude < minLat) minLat = p.latitude;
    if (p.latitude > maxLat) maxLat = p.latitude;
    if (p.longitude < minLng) minLng = p.longitude;
    if (p.longitude > maxLng) maxLng = p.longitude;
  }
  const latDelta = Math.max((maxLat - minLat) * 1.45, 0.02);
  const lngDelta = Math.max((maxLng - minLng) * 1.45, 0.02);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.min(latDelta, 45),
    longitudeDelta: Math.min(lngDelta, 45),
  };
}

/** Deep link to Apple Maps on iOS or Google Maps on Android for turn-by-turn directions. */
export function externalMapsUrl(
  point: MapPoint,
  label?: string | null,
  os: string = Platform.OS,
): string {
  const ll = `${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;
  const q = encodeURIComponent((label ?? '').trim() || 'Location');
  if (os === 'ios') {
    return `https://maps.apple.com/?ll=${ll}&q=${q}`;
  }
  return `geo:${ll}?q=${ll}(${q})`;
}

export async function openInNativeMaps(point: MapPoint, label?: string | null): Promise<boolean> {
  const url = externalMapsUrl(point, label, Platform.OS);
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    if (Platform.OS === 'android') {
      try {
        await Linking.openURL(
          `https://www.google.com/maps/search/?api=1&query=${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`,
        );
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}
