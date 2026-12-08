import { logger } from '@/lib/logger';

import { listAutoCheckInTargets } from './api';
import { applyGeofences, stopGeofences } from './background';
import { isAutoCheckInEnabled, setAutoCheckInEnabled } from './auto-check-in-preference';
import {
  backgroundAccess,
  locationAccess,
  requestBackgroundAccess,
  requestLocationAccess,
  type BackgroundAccess,
} from './location';

export type AutoCheckInState =
  | { kind: 'on'; watching: number }
  | { kind: 'off' }
  // The member asked for it but the phone's "Always" permission isn't granted.
  | { kind: 'needs_permission' };

/**
 * Brings the phone's watched areas in line with the member's choice and the events
 * they're going to. Safe to call often (app start, coming back to the app, choosing
 * I'm Going). Does nothing unless the member turned automatic check-in on AND the
 * phone still grants "Always" location.
 */
export async function syncAutoCheckIn(userId: string | null): Promise<AutoCheckInState> {
  if (!userId) {
    await stopGeofences();
    return { kind: 'off' };
  }
  if (!(await isAutoCheckInEnabled(userId))) {
    await stopGeofences();
    return { kind: 'off' };
  }
  if ((await backgroundAccess()).access !== 'granted') {
    await stopGeofences();
    return { kind: 'needs_permission' };
  }
  const targets = await listAutoCheckInTargets(userId);
  return { kind: 'on', watching: await applyGeofences(targets) };
}

export type EnableResult = 'enabled' | 'foreground_denied' | 'background_denied';

/**
 * The optional upgrade: asks for "While Using" if needed, then "Always". Only turns
 * the feature on when both are granted.
 */
export async function enableAutoCheckIn(userId: string): Promise<EnableResult> {
  const fg = await locationAccess();
  if (fg.access !== 'granted' && (await requestLocationAccess()) !== 'granted') {
    return 'foreground_denied';
  }
  const bg: BackgroundAccess = await requestBackgroundAccess();
  if (bg !== 'granted') return 'background_denied';
  await setAutoCheckInEnabled(userId, true);
  try {
    await syncAutoCheckIn(userId);
  } catch (e) {
    logger.warn('Starting automatic check-in failed', e);
  }
  return 'enabled';
}

export async function disableAutoCheckIn(userId: string): Promise<void> {
  await setAutoCheckInEnabled(userId, false);
  await stopGeofences();
}
