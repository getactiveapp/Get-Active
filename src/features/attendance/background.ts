import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';

import { checkIn, listAutoCheckInTargets, type AutoCheckInTarget } from './api';
import { isAutoCheckInEnabled } from './auto-check-in-preference';
import { backgroundAccess, currentFix } from './location';
import type { CheckInOutcome } from './outcomes';

/**
 * Automatic check-in on arrival (optional; needs "Always" location).
 *
 * The phone's geofencing service wakes the app when the member enters the area
 * around an event they're going to. The app then takes one fresh fix and sends it to
 * the same public.check_in the I'm Here button uses, so the database decides exactly
 * as it does for a tap. Nothing is decided on the phone.
 */
export const GEOFENCE_TASK = 'get-active-check-in-geofence';

/** iOS allows 20 monitored regions per app; Android allows far more. */
export const MAX_REGIONS = 20;
/** Phones can't reliably monitor smaller circles; the database still enforces the real radius. */
export const MIN_REGION_RADIUS_M = 100;
const RETRY_DELAYS_MS = [8000, 8000];

export function regionsFor(targets: AutoCheckInTarget[]): Location.LocationRegion[] {
  return targets.slice(0, MAX_REGIONS).map((t) => ({
    identifier: t.eventId,
    latitude: t.latitude,
    longitude: t.longitude,
    radius: Math.max(t.radiusM, MIN_REGION_RADIUS_M),
    notifyOnEnter: true,
    notifyOnExit: false,
  }));
}

/** Start (or replace) the watched areas, or stop watching when there are none. */
export async function applyGeofences(targets: AutoCheckInTarget[]): Promise<number> {
  const regions = regionsFor(targets);
  if (regions.length === 0) {
    await stopGeofences();
    return 0;
  }
  await Location.startGeofencingAsync(GEOFENCE_TASK, regions);
  return regions.length;
}

export async function stopGeofences(): Promise<void> {
  if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) {
    await Location.stopGeofencingAsync(GEOFENCE_TASK);
  }
}

/** Outcomes where trying again a few seconds later may help (still walking in, weak GPS). */
const RETRYABLE: readonly CheckInOutcome[] = ['outside_area', 'low_accuracy', 'invalid_location'];

export type ArrivalResult =
  CheckInOutcome | 'signed_out' | 'disabled' | 'no_permission' | 'no_location';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs when the phone reports the member entered an event's area. Exported so it can
 * be tested without the operating system.
 */
export async function handleArrival(
  eventId: string,
  options: { retryDelaysMs?: readonly number[] } = {},
): Promise<ArrivalResult> {
  if (!supabase) return 'signed_out';
  // The token may have expired while the app was asleep; getSession refreshes it.
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return 'signed_out';
  if (!(await isAutoCheckInEnabled(userId))) return 'disabled';
  if ((await backgroundAccess()).access !== 'granted') return 'no_permission';

  const delays = options.retryDelaysMs ?? RETRY_DELAYS_MS;
  let last: ArrivalResult = 'no_location';
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    let fix;
    try {
      fix = await currentFix();
    } catch (e) {
      logger.warn('Reading location on arrival failed', e);
      last = 'no_location';
    }
    if (fix) {
      const result = await checkIn(eventId, fix, 'background');
      last = result.outcome;
      if (!RETRYABLE.includes(result.outcome)) break;
    }
    const delay = delays[attempt];
    if (delay === undefined) break;
    await sleep(delay);
  }
  // Done with this event (checked in, closed or refused): stop watching it.
  if (last !== 'outside_area' && last !== 'low_accuracy' && last !== 'not_open_yet') {
    try {
      await applyGeofences(await listAutoCheckInTargets(userId));
    } catch (e) {
      logger.warn('Updating watched areas failed', e);
    }
  }
  return last;
}

interface GeofenceTaskBody {
  eventType: Location.GeofencingEventType;
  region: Location.LocationRegion;
}

// Must be registered at module scope, and this module must load when the app is
// started in the background: src/entry.ts imports it before the router.
TaskManager.defineTask<GeofenceTaskBody>(GEOFENCE_TASK, async ({ data, error }) => {
  if (error) {
    logger.warn('Geofencing task failed', error);
    return;
  }
  if (data.eventType !== Location.GeofencingEventType.Enter || !data.region.identifier) return;
  try {
    await handleArrival(data.region.identifier);
  } catch (e) {
    logger.warn('Automatic check-in failed', e);
  }
});
