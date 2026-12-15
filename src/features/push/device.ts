import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { logger } from '@/lib/logger';
import { palette } from '@/theme/colors';

import { registerPushToken, unregisterPushToken } from './api';

/**
 * Push on this phone:
 *  - on: allowed by the phone and registered with Get Active
 *  - off: not turned on yet (the phone can still ask)
 *  - blocked: turned off in the phone's settings
 *  - unsupported: not a phone (web)
 *  - not_configured: this build has no EAS project id, so it can't get a push token
 */
export type DevicePushState = 'on' | 'off' | 'blocked' | 'unsupported' | 'not_configured';

const TOKEN_KEY = 'ga.push-token';

export class PushSetupError extends Error {}

function platform(): 'ios' | 'android' | null {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null;
}

export function pushProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
}

export async function devicePushState(): Promise<DevicePushState> {
  if (!platform()) return 'unsupported';
  if (!pushProjectId()) return 'not_configured';
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted) return (await SecureStore.getItemAsync(TOKEN_KEY)) ? 'on' : 'off';
  return permission.canAskAgain ? 'off' : 'blocked';
}

/** Android needs a channel before anything shows. Brand red light. */
export async function configurePushChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: 'Get Active',
    importance: AndroidImportance.HIGH,
    lightColor: palette.red[500],
  });
}

async function fetchAndRegister(): Promise<void> {
  const os = platform();
  const projectId = pushProjectId();
  if (!os || !projectId)
    throw new PushSetupError('Push notifications aren’t set up in this build.');
  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (e) {
    logger.warn('Getting a push token failed', e);
    throw new PushSetupError(
      'This phone couldn’t get a push token. Push needs Get Active’s Apple / Firebase push setup, which isn’t finished yet.',
    );
  }
  await registerPushToken(token, os);
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

/** Asks the phone for permission (only when the member taps "Turn on"), then registers. */
export async function enablePushOnDevice(): Promise<DevicePushState> {
  if (!platform()) return 'unsupported';
  if (!pushProjectId()) return 'not_configured';
  await configurePushChannel();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (!permission.granted) return permission.canAskAgain ? 'off' : 'blocked';
  await fetchAndRegister();
  return 'on';
}

/** On sign-in / app start: refresh the registration if the phone already allows push. */
export async function syncPushRegistration(): Promise<void> {
  if (!platform() || !pushProjectId()) return;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return;
  await configurePushChannel();
  await fetchAndRegister();
}

/** Stop pushes to this phone (turning push off here, or signing out). */
export async function disablePushOnDevice(): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return;
  await unregisterPushToken(token);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}
