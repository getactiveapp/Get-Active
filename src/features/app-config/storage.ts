import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Last known remote app config, kept on the device so the app lock and
 * minimum-version check still apply while offline. Not secret; stored with the
 * same SecureStore used for the session on phones, and localStorage on web.
 */
const KEY = 'getactive.app_config.v1';

export async function readCachedConfig(): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      return globalThis.localStorage?.getItem(KEY) ?? null;
    }
    return await SecureStore.getItemAsync(KEY);
  } catch {
    return null;
  }
}

export async function writeCachedConfig(value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      globalThis.localStorage?.setItem(KEY, value);
      return;
    }
    await SecureStore.setItemAsync(KEY, value);
  } catch {
    // Cache failures never block the app.
  }
}
