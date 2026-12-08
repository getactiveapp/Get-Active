import * as Location from 'expo-location';

import type { Fix } from './geo';

/**
 * Location for I'm Here. Foreground reads happen only while the event page or the
 * verification screen is open. The optional "Always" upgrade (see the bottom of this
 * file and background.ts) lets the phone check you in on arrival. Fixes are never
 * stored on the device; check_in sends one fix and the database keeps only the
 * distance and accuracy.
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

/**
 * "Always" location, the optional upgrade that lets the phone check you in when you
 * arrive. Only ever asked for after "While Using the App" is granted, and only when
 * the member chooses it. On Android 11+ the system sends people to Settings for this.
 */
export type BackgroundAccess = 'granted' | 'denied' | 'undetermined';

export async function backgroundAccess(): Promise<{
  access: BackgroundAccess;
  canAskAgain: boolean;
}> {
  const perm = await Location.getBackgroundPermissionsAsync();
  return {
    access:
      perm.status === Location.PermissionStatus.GRANTED
        ? 'granted'
        : perm.status === Location.PermissionStatus.DENIED
          ? 'denied'
          : 'undetermined',
    canAskAgain: perm.canAskAgain,
  };
}

export async function requestBackgroundAccess(): Promise<BackgroundAccess> {
  const perm = await Location.requestBackgroundPermissionsAsync();
  return perm.status === Location.PermissionStatus.GRANTED ? 'granted' : 'denied';
}
