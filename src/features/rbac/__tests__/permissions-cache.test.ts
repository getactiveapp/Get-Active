import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  PERMISSIONS_TTL_MS,
  clearPermissionsCache,
  invalidateCachedPermissions,
  readCachedPermissions,
  sharedPermissionsRequest,
  subscribePermissions,
  writeCachedPermissions,
} from '../permissions-cache';

beforeEach(() => clearPermissionsCache());

describe('permissions cache (Phase 14)', () => {
  it('reuses an answer for the same user and role for up to a minute', () => {
    writeCachedPermissions('u1:student:verified', ['posts.view'], 1_000);
    expect(readCachedPermissions('u1:student:verified', 1_000 + PERMISSIONS_TTL_MS)).toEqual([
      'posts.view',
    ]);
    expect(readCachedPermissions('u1:student:verified', 1_001 + PERMISSIONS_TTL_MS)).toBeNull();
  });

  it('never answers for a different user or after a role or verification change', () => {
    writeCachedPermissions('u1:student:verified', ['posts.view'], 1_000);
    expect(readCachedPermissions('u2:student:verified', 1_000)).toBeNull();
    expect(readCachedPermissions('u1:active_member:verified', 1_000)).toBeNull();
    // Only one user is kept: signing in as someone else replaces the answer.
    writeCachedPermissions('u2:student:verified', ['events.view'], 2_000);
    expect(readCachedPermissions('u1:student:verified', 2_000)).toBeNull();
  });

  it('forgets an answer when a screen reloads', () => {
    writeCachedPermissions('u1:student:verified', ['posts.view']);
    invalidateCachedPermissions('u1:student:verified');
    expect(readCachedPermissions('u1:student:verified')).toBeNull();
  });

  it('shares one request between screens that ask at the same time', async () => {
    let resolve: (v: readonly string[]) => void = () => undefined;
    const run = jest.fn(() => new Promise<readonly string[]>((r) => (resolve = r)));
    const a = sharedPermissionsRequest('k', run);
    const b = sharedPermissionsRequest('k', run);
    expect(run).toHaveBeenCalledTimes(1);
    resolve(['posts.view']);
    await expect(a).resolves.toEqual(['posts.view']);
    await expect(b).resolves.toEqual(['posts.view']);
    // After it settles the next ask is a new request.
    void sharedPermissionsRequest('k', run).catch(() => undefined);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not keep failed requests around', async () => {
    const run = jest.fn(() => Promise.reject(new Error('offline')));
    await expect(sharedPermissionsRequest('k', run)).rejects.toThrow('offline');
    await expect(sharedPermissionsRequest('k', run)).rejects.toThrow('offline');
    expect(run).toHaveBeenCalledTimes(2);
    expect(readCachedPermissions('k')).toBeNull();
  });

  it('tells mounted screens when a newer answer arrives', () => {
    const listener = jest.fn();
    const stop = subscribePermissions(listener);
    writeCachedPermissions('u1:student:verified', ['posts.view']);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    writeCachedPermissions('u1:student:verified', ['posts.view']);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
