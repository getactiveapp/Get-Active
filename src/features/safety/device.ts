import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Linking } from 'react-native';

import type { DevicePermission, PermissionState } from './labels';

type Perm = { status: string; granted: boolean; accessPrivileges?: string };

function toState(p: Perm): PermissionState {
  if (p.accessPrivileges === 'limited') return 'limited';
  if (p.granted) return 'granted';
  return p.status === 'denied' ? 'denied' : 'undetermined';
}

async function safe(read: () => Promise<Perm>): Promise<PermissionState> {
  try {
    return toState(await read());
  } catch {
    return 'unavailable';
  }
}

/** Reads (never requests) the phone's permission for each feature. */
export async function readDevicePermissions(): Promise<Record<DevicePermission, PermissionState>> {
  const [location, notifications, camera, photos] = await Promise.all([
    safe(() => Location.getForegroundPermissionsAsync()),
    safe(() => Notifications.getPermissionsAsync()),
    safe(() => ImagePicker.getCameraPermissionsAsync()),
    safe(() => ImagePicker.getMediaLibraryPermissionsAsync()),
  ]);
  return { location, notifications, camera, photos };
}

export function openAppSettings(): Promise<void> {
  return Linking.openSettings();
}
