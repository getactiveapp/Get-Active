import { useEffect, useState } from 'react';

import { useSession } from '@/features/auth';
import { supabase } from '@/lib/supabase';
import type { AppRole } from '@/types/database';

export interface MyRolesState {
  status: 'idle' | 'loading' | 'ready';
  roles: ReadonlySet<AppRole>;
  isOwner: boolean;
  isUniversityAdmin: boolean;
}

const EMPTY_ROLES: ReadonlySet<AppRole> = new Set();

/**
 * Signed-in user's effective backend roles from `my_roles()`.
 * UI display helper only — every authorization rule is enforced in Postgres.
 */
export function useMyRoles(): MyRolesState {
  const { status, session } = useSession();
  const userId = status === 'signed_in' ? (session?.user.id ?? null) : null;
  const [loaded, setLoaded] = useState<{ userId: string; roles: ReadonlySet<AppRole> } | null>(
    null,
  );

  useEffect(() => {
    if (!userId || !supabase) return;
    let cancelled = false;
    Promise.resolve(supabase.rpc('my_roles'))
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !Array.isArray(data)) {
          setLoaded({ userId, roles: EMPTY_ROLES });
          return;
        }
        const next = new Set<AppRole>();
        for (const row of data) {
          if (row && typeof row.role === 'string') next.add(row.role as AppRole);
        }
        setLoaded({ userId, roles: next });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ userId, roles: EMPTY_ROLES });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!userId) {
    return { status: 'idle', roles: EMPTY_ROLES, isOwner: false, isUniversityAdmin: false };
  }
  if (!loaded || loaded.userId !== userId) {
    return { status: 'loading', roles: EMPTY_ROLES, isOwner: false, isUniversityAdmin: false };
  }
  return {
    status: 'ready',
    roles: loaded.roles,
    isOwner: loaded.roles.has('owner'),
    isUniversityAdmin: loaded.roles.has('university_admin'),
  };
}
