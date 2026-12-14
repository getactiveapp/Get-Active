import type { NotificationCategory, NotificationPreference } from '@/types/database';

/** Push settings for one member (public.notification_settings). Missing row = these defaults. */
export interface PushSettings {
  push_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
}

export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  push_enabled: true,
  quiet_hours_enabled: false,
  quiet_start: '22:00:00',
  quiet_end: '07:00:00',
};

/** Quiet hours start / end choices (campus time). */
export const QUIET_START_CHOICES = ['21:00:00', '22:00:00', '23:00:00', '00:00:00'] as const;
export const QUIET_END_CHOICES = ['06:00:00', '07:00:00', '08:00:00', '09:00:00'] as const;

/** "22:00:00" -> "10 PM", "07:30:00" -> "7:30 AM", "00:00:00" -> "Midnight". */
export function formatClock(value: string): string {
  const [hRaw, mRaw] = value.split(':');
  const h = Number(hRaw);
  const m = Number(mRaw ?? '0');
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  if (h === 0 && m === 0) return 'Midnight';
  if (h === 12 && m === 0) return 'Noon';
  const suffix = h < 12 ? 'AM' : 'PM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${hour12} ${suffix}` : `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function describeQuietHours(settings: PushSettings): string {
  if (!settings.quiet_hours_enabled) return 'Off';
  return `${formatClock(settings.quiet_start)} to ${formatClock(settings.quiet_end)}, campus time`;
}

/** Push for a category: on unless the member turned push (or the category itself) off. */
export function isPushEnabledFor(
  category: NotificationCategory,
  prefs: readonly Pick<NotificationPreference, 'category' | 'in_app_enabled' | 'push_enabled'>[],
): boolean {
  const row = prefs.find((p) => p.category === category);
  if (!row) return true;
  const inAppLocked = category === 'account' || category === 'event_reminders';
  return (inAppLocked || row.in_app_enabled) && row.push_enabled;
}

/** Plain-language meaning of a delivery error from the Expo push service. */
export function pushErrorLabel(error: string): string {
  switch (error) {
    case 'InvalidCredentials':
      return 'Push keys aren’t set up yet (Apple APNs key or Firebase credentials)';
    case 'DeviceNotRegistered':
      return 'The app was removed or notifications were reset on that phone';
    case 'MessageTooBig':
      return 'The message was too long for a push';
    case 'MessageRateExceeded':
      return 'Too many pushes to one phone at once';
    case 'no_response':
      return 'The push service didn’t answer';
    case 'missing_ticket':
      return 'The push service skipped a message';
    default:
      return error.startsWith('http_') ? `Push service error (${error.slice(5)})` : error;
  }
}
