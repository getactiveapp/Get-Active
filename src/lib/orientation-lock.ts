import * as ScreenOrientation from 'expo-screen-orientation';
import { Dimensions, Platform } from 'react-native';

import { logger } from './logger';

/**
 * Orientation policy (Jalen, Dec 29, 2026): phones stay locked upright (portrait); iPads and
 * Android tablets rotate freely, including iPad Split View / Stage Manager and resizable windows.
 *
 * - iOS: enforced natively by Info.plist (app.config.ts ios.infoPlist):
 *   UISupportedInterfaceOrientations = portrait only, UISupportedInterfaceOrientations~ipad = all four.
 *   Nothing here touches iOS, so the runtime never fights the plist.
 * - Android: the manifest leaves the activity unspecified (orientation: 'default'), and at app
 *   start phones are locked to portrait with expo-screen-orientation. Tablets are left alone.
 */

/** Android's standard tablet threshold: smallest screen width >= 600dp means a tablet. */
export const ANDROID_TABLET_MIN_SMALLEST_WIDTH_DP = 600;

export interface OrientationDeviceInfo {
  platform: string;
  /** Screen width in dp (not the window: unaffected by split-screen or rotation). */
  screenWidth: number;
  /** Screen height in dp. */
  screenHeight: number;
}

/** True when the Android device is a tablet (smallest width >= 600dp). */
export function isAndroidTablet(screenWidth: number, screenHeight: number): boolean {
  const smallestWidth = Math.min(screenWidth, screenHeight);
  if (!Number.isFinite(smallestWidth) || smallestWidth <= 0) {
    // Unknown size: treat as a phone so it stays upright, matching the phone-first default.
    return false;
  }
  return smallestWidth >= ANDROID_TABLET_MIN_SMALLEST_WIDTH_DP;
}

/**
 * Decide whether to lock portrait at startup.
 * Only Android phones are locked here; iOS is handled by Info.plist, web has no lock, and
 * Android tablets stay free to rotate.
 */
export function shouldLockPortraitAtStartup(device: OrientationDeviceInfo): boolean {
  if (device.platform !== 'android') return false;
  return !isAndroidTablet(device.screenWidth, device.screenHeight);
}

/**
 * Apply the startup orientation policy. Safe to call once from the app entry point.
 * Failures are logged, never hidden, and never crash the app.
 */
export async function applyStartupOrientationPolicy(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const { width, height } = Dimensions.get('screen');
  if (
    !shouldLockPortraitAtStartup({
      platform: Platform.OS,
      screenWidth: width,
      screenHeight: height,
    })
  ) {
    return;
  }
  try {
    await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  } catch (error: unknown) {
    logger.error('Could not lock the phone to portrait orientation', error);
  }
}
