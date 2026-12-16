import { useCallback, useEffect, useMemo, useState } from 'react';

import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';

import {
  invalidateCachedPermissions,
  readCachedPermissions,
  readLastPermissions,
  sharedPermissionsRequest,
  subscribePermissions,
  writeCachedPermissions,
} from './permissions-cache';
import { PermissionSet } from './permissions';

export type PermissionsState =
  | { status: 'idle' | 'loading' | 'ready'; permissions: PermissionSet }
  | { status: 'error'; permissions: PermissionSet; message: string };

type Settled =
  | { status: 'ready'; permissions: PermissionSet }
  | { status: 'error'; permissions: PermissionSet; message: string };

const LOAD_ERROR =
  'We couldn’t load your account permissions. Check your connection and try again.';

async function fetchPermissions(): Promise<readonly string[]> {
  const client = supabase;
  if (!client) throw new Error('Backend not configured');
  const { data, error } = await client.rpc('my_permissions');
  if (error) throw error;
  return (data ?? []).map((row) => row.permission);
}

/**
 * Loads the signed-in user's effective permissions from the backend
 * (`my_permissions()` RPC). Until loaded, or on error, the set is EMPTY: the UI
 * fails closed and simply hides privileged actions.
 *
 * Screens share one short-lived answer (see permissions-cache.ts), so opening a screen doesn't
 * send another request when the answer is less than a minute old.
 */
export function usePermissions(): PermissionsState & { reload: () => void } {
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const profile = useMyProfile();
  // Re-fetch when the role or verification changes (e.g. an approval lands).
  const profileVersion =
    profile.status === 'ready'
      ? `${profile.profile.account_type}:${profile.profile.verification_status}`
      : profile.status;
  const cacheKey = supabase && userId ? `${userId}:${profileVersion}` : null;
  const [nonce, setNonce] = useState(0);
  const requestKey = cacheKey ? `${cacheKey}:${nonce}` : null;
  const [result, setResult] = useState<{ key: string; state: Settled } | null>(null);
  // Bumped when another screen stores a newer answer for the same user.
  const [, setStoreVersion] = useState(0);

  useEffect(() => subscribePermissions(() => setStoreVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!cacheKey || !requestKey) return;
    // A fresh shared answer is enough unless this screen asked to reload.
    if (nonce === 0 && readCachedPermissions(cacheKey)) return;
    let cancelled = false;
    sharedPermissionsRequest(requestKey, fetchPermissions).then(
      (permissions) => {
        writeCachedPermissions(cacheKey, permissions);
        if (cancelled) return;
        setResult({
          key: requestKey,
          state: { status: 'ready', permissions: new PermissionSet(permissions) },
        });
      },
      (error: unknown) => {
        if (cancelled) return;
        logger.error('Failed to load permissions', error);
        setResult({
          key: requestKey,
          state: { status: 'error', permissions: PermissionSet.empty(), message: LOAD_ERROR },
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [cacheKey, requestKey, nonce]);

  const reload = useCallback(() => {
    if (cacheKey) invalidateCachedPermissions(cacheKey);
    setNonce((n) => n + 1);
  }, [cacheKey]);

  // Last known answer, even past the TTL: freshness only decides whether to ask again on mount.
  const cached = cacheKey ? readLastPermissions(cacheKey) : null;
  // Same object while the shared answer is the same, so screens can use it in effect deps.
  const cachedSet = useMemo(() => (cached ? new PermissionSet(cached) : null), [cached]);
  let state: PermissionsState;
  if (!requestKey) state = { status: 'idle', permissions: PermissionSet.empty() };
  else if (cachedSet && (!result || result.key !== requestKey || result.state.status === 'ready'))
    // The shared answer is the newest one any screen has seen for this user.
    state = { status: 'ready', permissions: cachedSet };
  else if (result && result.key === requestKey) state = result.state;
  else state = { status: 'loading', permissions: PermissionSet.empty() };

  return { ...state, reload };
}
