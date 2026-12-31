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
  'door_code_required',
  'invalid_door_code',
  'door_code_rate_limited',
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
    case 'door_code_required':
      return {
        title: 'Door code needed',
        message:
          'Ask the host for today’s door code, then enter the 6 digits to finish checking in.',
      };
    case 'invalid_door_code':
      return {
        title: 'That door code didn’t work',
        message:
          'Check the host’s screen for the latest 6-digit code — it refreshes automatically.',
      };
    case 'door_code_rate_limited':
      return {
        title: 'Too many door code tries',
        message: 'Wait a few minutes before trying another code, or ask the host for help.',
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

/** Outcomes returned by public.manual_check_in (migration 2300). */
export const MANUAL_OUTCOMES = [
  'requested',
  'already_checked_in',
  'already_requested',
  'revoked',
  'not_found',
  'not_allowed',
  'cancelled',
  'not_registered',
  'no_check_in_area',
  'not_open_yet',
  'ended',
  'invalid_reason',
  'invalid_name',
  'invalid_year',
  'invalid_email',
  'email_mismatch',
  'rate_limited',
] as const;
export type ManualOutcome = (typeof MANUAL_OUTCOMES)[number];

export function isManualOutcome(value: string): value is ManualOutcome {
  return (MANUAL_OUTCOMES as readonly string[]).includes(value);
}

/** Why someone is using the manual form. Sent to the database and shown to the reviewing admin. */
export const MANUAL_REASONS = [
  'location_off',
  'permission_denied',
  'no_gps_signal',
  'unsupported_device',
] as const;
export type ManualReason = (typeof MANUAL_REASONS)[number];

export const MANUAL_REASON_LABELS: Record<ManualReason, string> = {
  location_off: 'Location is turned off on my phone',
  permission_denied: 'I didn’t allow location for Get Active',
  no_gps_signal: 'My phone can’t get a GPS signal here',
  unsupported_device: 'My phone doesn’t have GPS',
};

export function manualOutcomeMessage(outcome: ManualOutcome): { title: string; message: string } {
  switch (outcome) {
    case 'requested':
      return {
        title: 'Sent for review',
        message:
          'A University Admin will confirm it. Until then it shows as pending, not verified.',
      };
    case 'already_checked_in':
      return { title: 'You’re already checked in', message: 'Your attendance was recorded.' };
    case 'already_requested':
      return {
        title: 'Already sent',
        message: 'You already asked to be checked in. A University Admin will review it.',
      };
    case 'revoked':
      return {
        title: 'Check-in removed',
        message: 'A University Admin removed or didn’t approve a check-in for this event.',
      };
    case 'invalid_name':
      return { title: 'Check your name', message: 'Enter your first and last name.' };
    case 'invalid_year':
      return { title: 'Check your class year', message: 'Enter a four-digit class year.' };
    case 'invalid_email':
      return {
        title: 'Check your student email',
        message: 'Use your school email address, in the format your school uses.',
      };
    case 'email_mismatch':
      return {
        title: 'That isn’t your account’s email',
        message: 'Use the same school email you signed up to Get Active with.',
      };
    case 'invalid_reason':
      return { title: 'Choose a reason', message: 'Tell us why location isn’t working.' };
    case 'rate_limited':
      return {
        title: 'Too many tries',
        message: 'The form is paused for a while. Try again later, or ask the host for help.',
      };
    case 'not_open_yet':
      return { title: 'Not open yet', message: 'Check-in opens shortly before the event starts.' };
    case 'ended':
      return { title: 'Event ended', message: 'Check-in closed when the event ended.' };
    case 'cancelled':
      return { title: 'Event cancelled', message: 'This event was cancelled.' };
    case 'not_registered':
      return { title: 'Tap I’m Going first', message: 'Only people going can check in.' };
    case 'no_check_in_area':
      return {
        title: 'Check-in isn’t set up',
        message: 'The host hasn’t set a check-in area for this event.',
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
