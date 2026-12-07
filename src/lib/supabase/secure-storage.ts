import * as SecureStore from 'expo-secure-store';

/**
 * Supabase auth storage adapter backed by the iOS Keychain / Android Keystore
 * (expo-secure-store).
 *
 * SecureStore values are limited to ~2 KB, and a Supabase session (access + refresh
 * token + user) is often larger, so values are split into chunks stored under
 * `<key>.<n>` with a `<key>.chunks` count. Nothing is ever written to plain
 * AsyncStorage.
 */

const CHUNK_SIZE = 1800;
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

// SecureStore keys may only contain alphanumerics, ".", "-" and "_".
function sanitize(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

async function readCount(key: string): Promise<number> {
  const raw = await SecureStore.getItemAsync(`${key}.chunks`, OPTIONS);
  const n = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function removeChunks(key: string, from: number, to: number): Promise<void> {
  const deletions: Promise<void>[] = [];
  for (let i = from; i < to; i += 1) {
    deletions.push(SecureStore.deleteItemAsync(`${key}.${i}`, OPTIONS));
  }
  await Promise.all(deletions);
}

export const secureSessionStorage = {
  async getItem(rawKey: string): Promise<string | null> {
    const key = sanitize(rawKey);
    const count = await readCount(key);
    if (count === 0) return null;
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${key}.${i}`, OPTIONS)),
    );
    if (parts.some((p) => p === null)) {
      // Partial write (e.g. app killed mid-save): treat as signed out rather than corrupt.
      await this.removeItem(rawKey);
      return null;
    }
    return parts.join('');
  },

  async setItem(rawKey: string, value: string): Promise<void> {
    const key = sanitize(rawKey);
    const previous = await readCount(key);
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) {
      chunks.push(value.slice(i, i + CHUNK_SIZE));
    }
    await Promise.all(chunks.map((c, i) => SecureStore.setItemAsync(`${key}.${i}`, c, OPTIONS)));
    await SecureStore.setItemAsync(`${key}.chunks`, String(chunks.length), OPTIONS);
    if (previous > chunks.length) await removeChunks(key, chunks.length, previous);
  },

  async removeItem(rawKey: string): Promise<void> {
    const key = sanitize(rawKey);
    const count = await readCount(key);
    await removeChunks(key, 0, count);
    await SecureStore.deleteItemAsync(`${key}.chunks`, OPTIONS);
  },
};
