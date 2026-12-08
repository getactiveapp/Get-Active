import * as SecureStore from 'expo-secure-store';

import type { ColorScheme } from './colors';

/** What the person picked under Profile → Appearance. "system" follows the phone. */
export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system';

export const THEME_PREFERENCE_LABELS: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

/** Anything that isn't one of the three known values (missing, old, corrupted) means "system". */
export function parseThemePreference(raw: unknown): ThemePreference {
  return typeof raw === 'string' && (THEME_PREFERENCES as readonly string[]).includes(raw)
    ? (raw as ThemePreference)
    : DEFAULT_THEME_PREFERENCE;
}

/**
 * The scheme to draw with. "system" uses the phone's setting; when the phone doesn't report
 * one (null/undefined) the app falls back to dark, which is the brand look.
 */
export function resolveColorScheme(
  preference: ThemePreference,
  system: ColorScheme | 'unspecified' | null | undefined,
): ColorScheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'light' ? 'light' : 'dark';
}

/**
 * The value for `Appearance.setColorScheme`, which also makes native pieces (date pickers,
 * alerts, keyboards) follow the choice. 'unspecified' hands control back to the phone.
 */
export function nativeSchemeFor(preference: ThemePreference): ColorScheme | 'unspecified' {
  return preference === 'system' ? 'unspecified' : preference;
}

/**
 * Stored on this phone only (no database column). The choice is the same for everyone who
 * signs in on the device, so it isn't tied to a user id.
 */
const KEY = 'getactive.theme.preference';
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export async function loadThemePreference(): Promise<ThemePreference> {
  return parseThemePreference(await SecureStore.getItemAsync(KEY, OPTIONS));
}

export async function saveThemePreference(preference: ThemePreference): Promise<void> {
  if (preference === DEFAULT_THEME_PREFERENCE) await SecureStore.deleteItemAsync(KEY, OPTIONS);
  else await SecureStore.setItemAsync(KEY, preference, OPTIONS);
}
