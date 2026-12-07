import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { isDevelopment, supabaseEnv } from '@/config/env';
import { logger } from '@/lib/logger';
import { startAuthAutoRefresh, supabase } from '@/lib/supabase';

/**
 * Session state for the whole app.
 *
 * `status` drives routing in app/_layout.tsx:
 *   - 'loading'        restoring a saved session from secure storage
 *   - 'unconfigured'   Supabase env vars are missing (dev setup problem)
 *   - 'signed_out'     no session → (auth) routes
 *   - 'signed_in'      valid session → (tabs) routes
 */
export type SessionStatus = 'loading' | 'unconfigured' | 'signed_out' | 'signed_in';

interface SessionContextValue {
  status: SessionStatus;
  session: Session | null;
  /** Human-readable configuration problem when status is 'unconfigured'. */
  configError: string | null;
  signOut: () => Promise<void>;
  /**
   * Development builds only: browse the signed-in app shell without an account so
   * navigation and the design system can be reviewed before Phase 2 auth exists.
   * Always false in preview / production builds.
   */
  devPreview: boolean;
  setDevPreview: (enabled: boolean) => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<SessionStatus>(supabase ? 'loading' : 'unconfigured');
  const [devPreview, setDevPreviewState] = useState(false);

  useEffect(() => {
    const client = supabase;
    if (!client) return;

    let cancelled = false;
    client.auth
      .getSession()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) logger.error('Failed to restore session', error);
        setSession(data.session);
        setStatus(data.session ? 'signed_in' : 'signed_out');
      })
      .catch((error: unknown) => {
        logger.error('Failed to restore session', error);
        if (!cancelled) setStatus('signed_out');
      });

    const { data: listener } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setStatus(next ? 'signed_in' : 'signed_out');
    });
    const stopRefresh = startAuthAutoRefresh();

    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
      stopRefresh();
    };
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      session,
      configError: supabaseEnv.ok ? null : supabaseEnv.reason,
      signOut: async () => {
        if (!supabase) return;
        const { error } = await supabase.auth.signOut();
        if (error) logger.error('Sign out failed', error);
      },
      devPreview: isDevelopment && devPreview,
      setDevPreview: (enabled: boolean) => setDevPreviewState(isDevelopment && enabled),
    }),
    [status, session, devPreview],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>.');
  return ctx;
}
