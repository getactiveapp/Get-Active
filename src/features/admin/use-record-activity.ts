import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { logger } from '@/lib/logger';

import { recordActivity } from './api';

/**
 * Tells the server the member opened the app today (one row per member per campus day,
 * no time or location; migration 4100). Runs on mount and whenever the app returns to the
 * foreground, at most once per local day per launch. Failures are logged, never shown:
 * analytics must not get in the way of using the app.
 */
export function useRecordActivity(enabled: boolean) {
  const lastDay = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const run = () => {
      const today = new Date().toDateString();
      if (lastDay.current === today) return;
      lastDay.current = today;
      recordActivity().catch((e: unknown) => {
        lastDay.current = null;
        logger.warn('Recording activity failed', e);
      });
    };
    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => sub.remove();
  }, [enabled]);
}
