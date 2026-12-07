import * as Location from 'expo-location';

import type { Fix } from './geo';

/**
 * Foreground location only. Nothing here runs in the background, and fixes are
 * never stored on the device; check_in sends one fix and the database keeps only
 * the distance and accuracy.
 */
export type LocationAccess = 'granted' | 'undetermined' | 'denied' | 'services_off';

export async function locationAccess(): Promise<{ access: LocationAccess; canAskAgain: boolean }> {
  const perm = await Location.getForegroundPermissionsAsync();
  if (perm.status === Location.PermissionStatus.GRANTED) {
    const on = await Location.hasServicesEnabledAsync();
    return { access: on ? 'granted' : 'services_off', canAskAgain: perm.canAskAgain };
  }
  return {
    access: perm.status === Location.PermissionStatus.DENIED ? 'denied' : 'undetermined',
    canAskAgain: perm.canAskAgain,
  };
}

export async function requestLocationAccess(): Promise<LocationAccess> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== Location.PermissionStatus.GRANTED) return 'denied';
  return (await Location.hasServicesEnabledAsync()) ? 'granted' : 'services_off';
}

function toFix(pos: Location.LocationObject): Fix {
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    accuracy: pos.coords.accuracy ?? null,
    mocked: pos.mocked === true,
  };
}

/** One fresh, high-accuracy fix (used for the actual check-in). */
export async function currentFix(): Promise<Fix> {
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest });
  return toFix(pos);
}

/** Live updates while the event page is open. Call remove() on the result. */
export function watchFix(onFix: (fix: Fix) => void): Promise<{ remove: () => void }> {
  return Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, distanceInterval: 10, timeInterval: 5000 },
    (pos) => onFix(toFix(pos)),
  );
}
