/**
 * Shared, short-lived cache for the signed-in user's permissions (spec §50 "Efficient database
 * queries"). Every screen that shows or hides an action asks for permissions; without sharing,
 * each of the ~35 screens that use them sent its own `my_permissions()` request on every visit.
 *
 * The backend still enforces every permission (RLS and RPC checks). This cache only decides what
 * the UI shows, and it is short: an answer is reused for at most PERMISSIONS_TTL_MS, a role or
 * verification change uses a new key, and `reload()` always asks the backend again.
 *
 * Deliberately has no imports so the Jest setup can clear it between tests without loading the
 * Supabase client.
 */
export const PERMISSIONS_TTL_MS = 60_000;

interface Entry {
  key: string;
  permissions: readonly string[];
  at: number;
}

let entry: Entry | null = null;
const inflight = new Map<string, Promise<readonly string[]>>();
const listeners = new Set<() => void>();

/** A fresh answer for this key, or null. */
export function readCachedPermissions(
  key: string,
  now: number = Date.now(),
): readonly string[] | null {
  if (!entry || entry.key !== key) return null;
  if (now - entry.at > PERMISSIONS_TTL_MS) return null;
  return entry.permissions;
}

/**
 * The last answer for this key, however old. Screens keep showing it while a fresher one loads,
 * so a screen that stays open past the TTL never drops back to "loading" (Phase 14 fix).
 */
export function readLastPermissions(key: string): readonly string[] | null {
  return entry && entry.key === key ? entry.permissions : null;
}

/** Stores the answer (only one user/key is kept) and tells every mounted screen. */
export function writeCachedPermissions(
  key: string,
  permissions: readonly string[],
  now: number = Date.now(),
) {
  entry = { key, permissions, at: now };
  for (const listener of [...listeners]) listener();
}

export function invalidateCachedPermissions(key?: string) {
  if (!key || entry?.key === key) entry = null;
}

export function subscribePermissions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** One request per key at a time; screens that mount together share it. */
export function sharedPermissionsRequest(
  key: string,
  run: () => Promise<readonly string[]>,
): Promise<readonly string[]> {
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = run().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

/** Test helper: forget everything. */
export function clearPermissionsCache() {
  entry = null;
  inflight.clear();
  listeners.clear();
}
