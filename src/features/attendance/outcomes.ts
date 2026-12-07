import { formatDistance, MAX_ACCURACY_M } from './geo';

/** Outcomes returned by public.check_in (migration 1900). */
export const CHECK_IN_OUTCOMES = [
  'verified',
  'already_checked_in',
  'revoked',
  'not_found',
  'not_allowed',
  'cancelled',
  'not_registered',
  'no_check_in_area',
  'not_open_yet',
  'ended',
  'invalid_location',
  'mock_location',
  'low_accuracy',
  'outside_area',
  'rate_limited',
] as const;
export type CheckInOutcome = (typeof CHECK_IN_OUTCOMES)[number];

export function isCheckInOutcome(value: string): value is CheckInOutcome {
  return (CHECK_IN_OUTCOMES as readonly string[]).includes(value);
}

export interface CheckInResult {
  outcome: CheckInOutcome;
  distanceM: number | null;
  radiusM: number | null;
  checkedInAt: string | null;
}

/** Plain-language explanation of a check-in result. */
export function outcomeMessage(result: CheckInResult): { title: string; message: string } {
  const away = result.distanceM !== null ? formatDistance(result.distanceM) : null;
  const radius = result.radiusM !== null ? formatDistance(result.radiusM) : null;
  switch (result.outcome) {
    case 'verified':
      return {
        title: 'You’re checked in',
        message: 'Your attendance is recorded. Enjoy the event!',
      };
    case 'already_checked_in':
      return {
        title: 'You’re already checked in',
        message: 'Your attendance was recorded earlier.',
      };
    case 'revoked':
      return {
        title: 'Check-in removed',
        message: 'A University Admin removed your check-in for this event, so it can’t be redone.',
      };
    case 'outside_area':
      return {
        title: 'You’re not at the event yet',
        message:
          away && radius
            ? `You’re about ${away} from the check-in area. Get within ${radius} and try again.`
            : 'Get closer to the event and try again.',
      };
    case 'low_accuracy':
      return {
        title: 'GPS signal too weak',
        message: `Your phone couldn’t pin your location closely enough (it needs to be within ${MAX_ACCURACY_M} m). Step outside or near a window, make sure Precise Location is on, and try again.`,
      };
    case 'mock_location':
      return {
        title: 'Location couldn’t be trusted',
        message:
          'Your phone reported a simulated location. Turn off any location-spoofing app or developer mock location and try again.',
      };
    case 'invalid_location':
      return {
        title: 'No location',
        message: 'We couldn’t get your location. Make sure Location is on and try again.',
      };
    case 'not_open_yet':
      return { title: 'Not open yet', message: 'I’m Here opens shortly before the event starts.' };
    case 'ended':
      return { title: 'Event ended', message: 'Check-in closed when the event ended.' };
    case 'cancelled':
      return { title: 'Event cancelled', message: 'This event was cancelled.' };
    case 'not_registered':
      return { title: 'Tap I’m Going first', message: 'Only people going can use I’m Here.' };
    case 'no_check_in_area':
      return {
        title: 'I’m Here isn’t set up',
        message: 'The host hasn’t set a check-in area for this event.',
      };
    case 'rate_limited':
      return {
        title: 'Too many tries',
        message:
          'I’m Here is paused for a few minutes after repeated tries. Wait a bit and try again.',
      };
    case 'not_allowed':
      return {
        title: 'Not available for your account',
        message: 'Your account type can’t record attendance.',
      };
    case 'not_found':
      return { title: 'Event not available', message: 'This event can’t be found.' };
  }
}
