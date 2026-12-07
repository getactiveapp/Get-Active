import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Relative times ("5m ago") refresh at least this often while shown. */
export const NOW_TICK_MS = 30_000;

/**
 * The current time, re-read every `intervalMs` and whenever the app returns to
 * the foreground, so relative timestamps don't go stale on an open screen.
 */
export function useNow(intervalMs: number = NOW_TICK_MS): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(new Date());
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [intervalMs]);
  return now;
}
