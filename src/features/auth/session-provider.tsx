import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { isDevelopment, supabaseEnv } from '@/config/env';
import { disablePushOnDevice } from '@/features/push/device';
import { logger } from '@/lib/logger';
import { startAuthAutoRefresh, supabase } from '@/lib/supabase';

/**
 * Session state for the whole app.
 *
 * `status` drives routing in app/_layout.tsx:
 *   - 'loading'        restoring a saved session from secure storage
 *   - 'unconfigured'   Supabase env vars are missing (dev setup problem)
 *   - 'signed_out'     no session → (auth) routes
 *   - 'signed_in'      valid session → account status / (tabs) routes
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
   * navigation and the design system can be reviewed without creating an account.
   * Always false in preview / production builds.
   */
  devPreview: boolean;
  setDevPreview: (enabled: boolean) => void;
  /**
   * True after a password-recovery link or code signed the user in. Routing then
   * shows only the "set a new password" screen until the password is changed.
   */
  recovery: boolean;
  finishRecovery: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<SessionStatus>(supabase ? 'loading' : 'unconfigured');
  const [devPreview, setDevPreviewState] = useState(false);
  const [recovery, setRecovery] = useState(false);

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

    const { data: listener } = client.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setRecovery(false);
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
        // Stop pushes to this phone first (needs the session). A failure doesn't block sign-out;
        // the next account that registers this phone takes it over.
        await disablePushOnDevice().catch((e: unknown) =>
          logger.warn('Removing this phone from push failed', e),
        );
        const { error } = await supabase.auth.signOut();
        if (error) logger.error('Sign out failed', error);
      },
      devPreview: isDevelopment && devPreview,
      setDevPreview: (enabled: boolean) => setDevPreviewState(isDevelopment && enabled),
      recovery: recovery && status === 'signed_in',
      finishRecovery: () => setRecovery(false),
    }),
    [status, session, devPreview, recovery],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>.');
  return ctx;
}
