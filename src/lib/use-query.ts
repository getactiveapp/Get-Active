import { useCallback, useEffect, useState } from 'react';

import { logger } from '@/lib/logger';

export type QueryState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; message: string };

type Settled<T> = { status: 'ready'; data: T } | { status: 'error'; message: string };

/**
 * Minimal async loader. `key` null means "don't run". State is derived from the
 * key so a new key immediately reads as loading (no setState in effects), unless
 * `keepPrevious` is set, in which case the last data stays up during a refresh.
 * Errors are logged and surfaced; nothing is swallowed.
 */
export function useQuery<T>(
  key: string | null,
  load: () => Promise<T>,
  errorMessage: string,
  options: { keepPrevious?: boolean } = {},
): QueryState<T> & { reload: () => void } {
  const [nonce, setNonce] = useState(0);
  const requestKey = key ? `${key}#${nonce}` : null;
  const [result, setResult] = useState<{ key: string; state: Settled<T> } | null>(null);

  useEffect(() => {
    if (!requestKey) return;
    let cancelled = false;
    load()
      .then((data) => {
        if (!cancelled) setResult({ key: requestKey, state: { status: 'ready', data } });
      })
      .catch((error: unknown) => {
        logger.error(errorMessage, error);
        if (!cancelled) {
          setResult({ key: requestKey, state: { status: 'error', message: errorMessage } });
        }
      });
    return () => {
      cancelled = true;
    };
    // `load` is intentionally keyed by `key`; callers pass inline closures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  let state: QueryState<T>;
  if (!requestKey) state = { status: 'idle' };
  else if (!result) state = { status: 'loading' };
  else if (result.key !== requestKey) {
    // Optionally keep showing the last successful data while refreshing.
    state =
      options.keepPrevious && result.state.status === 'ready'
        ? result.state
        : { status: 'loading' };
  } else state = result.state;
  return { ...state, reload };
}
