import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { secureSessionStorage } from '../secure-storage';

const mockStore = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => {
    if (v.length > 2048) throw new Error('value too large for SecureStore');
    mockStore.set(k, v);
  }),
  deleteItemAsync: jest.fn(async (k: string) => {
    mockStore.delete(k);
  }),
}));

beforeEach(() => mockStore.clear());

describe('secureSessionStorage', () => {
  it('round-trips a large session across chunks', async () => {
    const session = JSON.stringify({
      access_token: 'a'.repeat(5000),
      refresh_token: 'r'.repeat(50),
    });
    await secureSessionStorage.setItem('sb-project-auth-token', session);
    expect(await secureSessionStorage.getItem('sb-project-auth-token')).toBe(session);
    expect(mockStore.get('sb-project-auth-token.chunks')).toBe('3');
  });

  it('removes stale chunks when a value shrinks', async () => {
    await secureSessionStorage.setItem('k', 'x'.repeat(5000));
    await secureSessionStorage.setItem('k', 'short');
    expect(await secureSessionStorage.getItem('k')).toBe('short');
    expect(mockStore.has('k.1')).toBe(false);
  });

  it('removeItem clears every chunk', async () => {
    await secureSessionStorage.setItem('k', 'x'.repeat(4000));
    await secureSessionStorage.removeItem('k');
    expect(mockStore.size).toBe(0);
    expect(await secureSessionStorage.getItem('k')).toBeNull();
  });

  it('treats a partial write as signed out', async () => {
    await secureSessionStorage.setItem('k', 'x'.repeat(4000));
    mockStore.delete('k.1');
    expect(await secureSessionStorage.getItem('k')).toBeNull();
    expect(mockStore.size).toBe(0);
  });

  it('sanitizes keys SecureStore would reject', async () => {
    await secureSessionStorage.setItem('sb:auth/token', 'v');
    expect(mockStore.has('sb_auth_token.0')).toBe(true);
  });
});
