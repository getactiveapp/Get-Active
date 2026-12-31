import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { IosAlertStyle } from 'expo-notifications/build/NotificationPermissions.types';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { logger } from '@/lib/logger';
import { palette } from '@/theme/colors';

import { loadPushSettings, registerPushToken, unregisterPushToken } from './api';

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
const AUTO_PROMPT_KEY_PREFIX = 'ga.push-prompted.';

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

/** The registered token when this phone can display system notification banners. */
export async function systemBannerToken(): Promise<string | null> {
  if (!platform() || !pushProjectId()) return null;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return null;
  if (
    Platform.OS === 'ios' &&
    (permission.ios?.allowsAlert === false || permission.ios?.alertStyle === IosAlertStyle.NONE)
  ) {
    return null;
  }
  return (await SecureStore.getItemAsync(TOKEN_KEY)) || null;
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

/** Asks the phone for permission (when the member taps "Turn on"), then registers. */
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

/**
 * Automatic post-sign-in push registration for verified members:
 *  - Respects the member's Notification Settings master switch (push_enabled).
 *  - If OS permission is already granted, refreshes the Expo push token.
 *  - Otherwise, prompts once per member on this device and registers if granted.
 */
export async function ensurePushPermissionAndRegister(userId: string): Promise<DevicePushState> {
  if (!platform()) return 'unsupported';
  if (!pushProjectId()) return 'not_configured';

  const settings = await loadPushSettings();
  if (!settings.push_enabled) return 'off';

  await configurePushChannel();
  let permission = await Notifications.getPermissionsAsync();

  if (!permission.granted) {
    if (!permission.canAskAgain) return 'blocked';
    const promptKey = `${AUTO_PROMPT_KEY_PREFIX}${userId}`;
    const alreadyPrompted = await SecureStore.getItemAsync(promptKey);
    if (alreadyPrompted) return 'off';
    await SecureStore.setItemAsync(promptKey, '1');
    permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return permission.canAskAgain ? 'off' : 'blocked';
  }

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

/** Keeps the phone's app icon badge in sync with the live unread count. */
export async function syncAppBadgeCount(unread: number): Promise<void> {
  if (!platform()) return;
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(unread)));
  } catch (e) {
    logger.warn('Updating app icon badge count failed', e);
  }
}

/** Stop pushes to this phone (turning push off here, or signing out). */
export async function disablePushOnDevice(): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return;
  await unregisterPushToken(token);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}
