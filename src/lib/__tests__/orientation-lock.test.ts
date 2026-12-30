import { describe, expect, it } from '@jest/globals';

import {
  ANDROID_TABLET_MIN_SMALLEST_WIDTH_DP,
  isAndroidTablet,
  shouldLockPortraitAtStartup,
} from '../orientation-lock';

describe('orientation lock decision', () => {
  it('uses the Android 600dp smallest-width tablet threshold', () => {
    expect(ANDROID_TABLET_MIN_SMALLEST_WIDTH_DP).toBe(600);
  });

  it('treats Android phones as phones in portrait and landscape', () => {
    // Pixel-class phone 412x915
    expect(isAndroidTablet(412, 915)).toBe(false);
    expect(isAndroidTablet(915, 412)).toBe(false);
    // Small phone 360x640
    expect(isAndroidTablet(360, 640)).toBe(false);
    // Large phone just under the threshold
    expect(isAndroidTablet(599, 1000)).toBe(false);
  });

  it('treats Android tablets as tablets in portrait and landscape', () => {
    expect(isAndroidTablet(600, 960)).toBe(true);
    expect(isAndroidTablet(800, 1280)).toBe(true);
    expect(isAndroidTablet(1280, 800)).toBe(true);
  });

  it('treats an unknown screen size as a phone', () => {
    expect(isAndroidTablet(0, 0)).toBe(false);
    expect(isAndroidTablet(Number.NaN, 800)).toBe(false);
  });

  it('locks portrait at startup only on Android phones', () => {
    expect(
      shouldLockPortraitAtStartup({ platform: 'android', screenWidth: 412, screenHeight: 915 }),
    ).toBe(true);
    expect(
      shouldLockPortraitAtStartup({ platform: 'android', screenWidth: 915, screenHeight: 412 }),
    ).toBe(true);
  });

  it('leaves Android tablets free to rotate', () => {
    expect(
      shouldLockPortraitAtStartup({ platform: 'android', screenWidth: 800, screenHeight: 1280 }),
    ).toBe(false);
    expect(
      shouldLockPortraitAtStartup({ platform: 'android', screenWidth: 1280, screenHeight: 800 }),
    ).toBe(false);
  });

  it('never locks from JavaScript on iOS (Info.plist decides per device) or on web', () => {
    expect(
      shouldLockPortraitAtStartup({ platform: 'ios', screenWidth: 393, screenHeight: 852 }),
    ).toBe(false);
    expect(
      shouldLockPortraitAtStartup({ platform: 'ios', screenWidth: 1024, screenHeight: 1366 }),
    ).toBe(false);
    expect(
      shouldLockPortraitAtStartup({ platform: 'web', screenWidth: 390, screenHeight: 844 }),
    ).toBe(false);
  });
});
