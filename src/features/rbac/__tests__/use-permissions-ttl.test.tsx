import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';

import { PERMISSIONS_TTL_MS, writeCachedPermissions } from '../permissions-cache';
import { usePermissions } from '../use-permissions';

const mockRpc = jest.fn<(name: string) => Promise<{ data: unknown; error: null }>>();

jest.mock('@/lib/supabase', () => ({
  supabase: { rpc: (name: string) => mockRpc(name) },
}));
jest.mock('@/features/auth', () => ({
  useSession: () => ({ session: { user: { id: 'u1' } } }),
}));
jest.mock('@/features/profile', () => ({
  useMyProfile: () => ({
    status: 'ready',
    profile: { account_type: 'staff', verification_status: 'verified' },
  }),
}));

afterEach(() => {
  jest.restoreAllMocks();
});

describe('usePermissions (Phase 14)', () => {
  it('a screen left open past the cache lifetime keeps its permissions instead of loading forever', async () => {
    mockRpc.mockResolvedValue({ data: [{ permission: 'events.create' }], error: null });
    const first = await renderHook(() => usePermissions());
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    // A second screen opens while the answer is fresh, so it doesn't ask again.
    const second = await renderHook(() => usePermissions());
    expect(second.result.current.status).toBe('ready');
    expect(mockRpc).toHaveBeenCalledTimes(1);

    // Time passes beyond the TTL, then something re-renders both open screens.
    const later = Date.now() + PERMISSIONS_TTL_MS + 5_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    await act(async () => {
      writeCachedPermissions(
        'u1:staff:verified',
        ['events.create'],
        later - PERMISSIONS_TTL_MS - 1,
      );
    });
    await second.rerender({});
    await first.rerender({});
    expect(second.result.current.status).toBe('ready');
    expect(second.result.current.permissions.has('events.create')).toBe(true);
    expect(first.result.current.status).toBe('ready');
  });
});
