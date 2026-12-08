import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: (k: string) => Promise.resolve(mockStore.get(k) ?? null),
  setItemAsync: (k: string, v: string) => Promise.resolve(void mockStore.set(k, v)),
  deleteItemAsync: (k: string) => Promise.resolve(void mockStore.delete(k)),
}));

beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: (k: string) => Promise.resolve(mockStore.get(k) ?? null),
  setItemAsync: (k: string, v: string) => Promise.resolve(void mockStore.set(k, v)),
  deleteItemAsync: (k: string) => Promise.resolve(void mockStore.delete(k)),
}));

import {
  DEFAULT_THEME_PREFERENCE,
  loadThemePreference,
  nativeSchemeFor,
  parseThemePreference,
  resolveColorScheme,
  saveThemePreference,
} from '../preference';

beforeEach(() => mockStore.clear());

describe('parseThemePreference', () => {
  it('accepts the three choices', () => {
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
  });

  it('treats anything else as system', () => {
    for (const bad of [null, undefined, '', 'LIGHT', 'auto', 1, {}, 'dark ']) {
      expect(parseThemePreference(bad)).toBe('system');
    }
    expect(DEFAULT_THEME_PREFERENCE).toBe('system');
  });
});

describe('resolveColorScheme', () => {
  it('follows the phone when the choice is system', () => {
    expect(resolveColorScheme('system', 'light')).toBe('light');
    expect(resolveColorScheme('system', 'dark')).toBe('dark');
  });

  it('falls back to dark (the brand look) when the phone reports nothing', () => {
    expect(resolveColorScheme('system', null)).toBe('dark');
    expect(resolveColorScheme('system', undefined)).toBe('dark');
    expect(resolveColorScheme('system', 'unspecified')).toBe('dark');
  });

  it('ignores the phone when light or dark is chosen', () => {
    expect(resolveColorScheme('light', 'dark')).toBe('light');
    expect(resolveColorScheme('dark', 'light')).toBe('dark');
    expect(resolveColorScheme('light', null)).toBe('light');
  });
});

describe('nativeSchemeFor', () => {
  it('hands control back to the phone for system, forces the rest', () => {
    expect(nativeSchemeFor('system')).toBe('unspecified');
    expect(nativeSchemeFor('light')).toBe('light');
    expect(nativeSchemeFor('dark')).toBe('dark');
  });
});

describe('saved preference', () => {
  it('defaults to system when nothing is saved', async () => {
    await expect(loadThemePreference()).resolves.toBe('system');
  });

  it('round-trips light and dark', async () => {
    await saveThemePreference('light');
    await expect(loadThemePreference()).resolves.toBe('light');
    await saveThemePreference('dark');
    await expect(loadThemePreference()).resolves.toBe('dark');
  });

  it('choosing system clears the saved value', async () => {
    await saveThemePreference('dark');
    await saveThemePreference('system');
    expect(mockStore.size).toBe(0);
    await expect(loadThemePreference()).resolves.toBe('system');
  });

  it('ignores a corrupted saved value', async () => {
    mockStore.set('getactive.theme.preference', 'purple');
    await expect(loadThemePreference()).resolves.toBe('system');
  });
});
