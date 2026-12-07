import { useCallback, useEffect, useState } from 'react';

import { useSession } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';

import { PermissionSet } from './permissions';

export type PermissionsState =
  | { status: 'idle' | 'loading' | 'ready'; permissions: PermissionSet }
  | { status: 'error'; permissions: PermissionSet; message: string };

type Settled =
  | { status: 'ready'; permissions: PermissionSet }
  | { status: 'error'; permissions: PermissionSet; message: string };

/**
 * Loads the signed-in user's effective permissions from the backend
 * (`my_permissions()` RPC). Until loaded, or on error, the set is EMPTY: the UI
 * fails closed and simply hides privileged actions.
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
  const [nonce, setNonce] = useState(0);
  const requestKey = supabase && userId ? `${userId}:${nonce}:${profileVersion}` : null;
  const [result, setResult] = useState<{ key: string; state: Settled } | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client || !requestKey) return;
    let cancelled = false;
    void client.rpc('my_permissions').then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        logger.error('Failed to load permissions', error);
        setResult({
          key: requestKey,
          state: {
            status: 'error',
            permissions: PermissionSet.empty(),
            message:
              'We couldn’t load your account permissions. Check your connection and try again.',
          },
        });
        return;
      }
      setResult({
        key: requestKey,
        state: {
          status: 'ready',
          permissions: new PermissionSet((data ?? []).map((row) => row.permission)),
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [requestKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  let state: PermissionsState;
  if (!requestKey) state = { status: 'idle', permissions: PermissionSet.empty() };
  else if (!result || result.key !== requestKey)
    state = { status: 'loading', permissions: PermissionSet.empty() };
  else state = result.state;

  return { ...state, reload };
}
