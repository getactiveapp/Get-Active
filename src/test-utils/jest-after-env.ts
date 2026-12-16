/**
 * Runs before each test file's tests. The permissions cache is shared app-wide on purpose; tests
 * change permissions between cases, so each test starts with an empty cache.
 */
import { beforeEach } from '@jest/globals';

import { clearPermissionsCache } from '@/features/rbac/permissions-cache';

beforeEach(() => {
  clearPermissionsCache();
});
