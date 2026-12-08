import * as SecureStore from 'expo-secure-store';

/**
 * Whether this person turned on automatic check-in on this phone. Stored with the
 * person's id so someone else signing in on the same phone doesn't inherit it.
 */
const KEY = 'getactive.autoCheckIn.user';
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export async function isAutoCheckInEnabled(userId: string): Promise<boolean> {
  return (await SecureStore.getItemAsync(KEY, OPTIONS)) === userId;
}

export async function setAutoCheckInEnabled(userId: string, enabled: boolean): Promise<void> {
  if (enabled) await SecureStore.setItemAsync(KEY, userId, OPTIONS);
  else if ((await SecureStore.getItemAsync(KEY, OPTIONS)) === userId) {
    await SecureStore.deleteItemAsync(KEY, OPTIONS);
  }
}
