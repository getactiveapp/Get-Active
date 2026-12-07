import { isDevelopment } from '@/config/env';

/**
 * Minimal logger (spec §51: user-facing errors are understandable; technical errors
 * are logged). A crash-reporting backend (e.g. Sentry) can be wired in here later
 * without touching call sites. Never log tokens, passwords or precise locations.
 */
export const logger = {
  error(context: string, error: unknown): void {
    console.error(`[GetActive] ${context}`, error);
  },
  warn(context: string, detail?: unknown): void {
    if (isDevelopment) console.warn(`[GetActive] ${context}`, detail ?? '');
  },
};
