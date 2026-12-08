import type { Event, EventGeofence } from '@/types/database';

/**
 * Client-side mirror of the rules in public.check_in (migrations 1900 and 2300). The app
 * uses these only to explain what's happening and to enable the I'm Here button;
 * the database re-checks everything and is the only thing that records attendance.
 */
/** A 50 m area needs a fix good to 30 m; the database applies the same limit (migration 2300). */
export const MAX_ACCURACY_M = 30;
export const RADIUS_CHOICES = [50, 100, 200, 400] as const;
export const OPENS_CHOICES = [0, 15, 30, 60] as const;
export const DEFAULT_RADIUS_M = 50;
export const DEFAULT_OPENS_MINUTES = 15;
export const RADIUS_LIMITS = { min: 25, max: 1000 } as const;

const EARTH_RADIUS_M = 6371008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (haversine), same formula as private.distance_m. */
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type CheckInWindow =
  { state: 'not_open'; opensAt: Date } | { state: 'open'; closesAt: Date } | { state: 'ended' };

export function checkInWindow(
  event: Pick<Event, 'starts_at' | 'ends_at'>,
  fence: Pick<EventGeofence, 'opens_minutes_before'>,
  now: Date = new Date(),
): CheckInWindow {
  const opensAt = new Date(
    new Date(event.starts_at).getTime() - fence.opens_minutes_before * 60000,
  );
  const closesAt = new Date(event.ends_at);
  if (now >= closesAt) return { state: 'ended' };
  if (now < opensAt) return { state: 'not_open', opensAt };
  return { state: 'open', closesAt };
}

export interface Fix {
  latitude: number;
  longitude: number;
  /** Reported accuracy radius in metres, or null when the phone didn't say. */
  accuracy: number | null;
  mocked: boolean;
}

export type Proximity =
  | { state: 'inside'; distance: number }
  | { state: 'outside'; distance: number }
  | { state: 'low_accuracy'; accuracy: number | null }
  | { state: 'mock_location' };

export function proximity(
  fix: Fix,
  fence: Pick<EventGeofence, 'latitude' | 'longitude' | 'radius_m'>,
): Proximity {
  if (fix.mocked) return { state: 'mock_location' };
  if (fix.accuracy === null || fix.accuracy > MAX_ACCURACY_M)
    return { state: 'low_accuracy', accuracy: fix.accuracy };
  const distance = Math.round(distanceMeters(fence, fix));
  return distance <= fence.radius_m
    ? { state: 'inside', distance }
    : { state: 'outside', distance };
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}
