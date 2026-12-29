import { Platform } from 'react-native';

import { loadPreferences } from '@/features/notifications/api';
import { supabase } from '@/lib/supabase';
import type { Notification } from '@/types/database';

import { loadPushSettings } from './api';
import { systemBannerToken } from './device';
import type { PushSettings } from './settings';

function isQuiet(settings: PushSettings, timezone: string, date: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const now = (part('hour') % 24) * 3600 + part('minute') * 60 + part('second');
  const seconds = (time: string) => {
    const [h = 0, m = 0, s = 0] = time.split(':').map(Number);
    return h * 3600 + m * 60 + s;
  };
  const start = seconds(settings.quiet_start);
  const end = seconds(settings.quiet_end);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/**
 * Whether this notification is expected to arrive on this phone as a system push banner.
 * Checked for every notification so permission and settings changes apply immediately.
 */
export async function expectsSystemBanner(
  userId: string,
  notification: Notification,
): Promise<boolean> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return false;
  const token = await systemBannerToken();
  if (!token) return false;
  if (!supabase) throw new Error('Backend not configured');
  const client = supabase;

  const [settings, preferences, registration] = await Promise.all([
    loadPushSettings(),
    loadPreferences(),
    client
      .from('push_tokens')
      .select('id')
      .eq('user_id', userId)
      .eq('token', token)
      .is('disabled_at', null)
      .maybeSingle(),
  ]);
  if (registration.error) throw registration.error;
  if (!registration.data || !settings.push_enabled) return false;

  const preference = preferences.find((p) => p.category === notification.category);
  if (preference && (!preference.push_enabled || !preference.in_app_enabled)) return false;

  if (settings.quiet_hours_enabled) {
    const profile = await client
      .from('profiles')
      .select('university_id')
      .eq('id', userId)
      .maybeSingle();
    if (profile.error) throw profile.error;
    let timezone = 'America/New_York';
    const universityId = profile.data?.university_id;
    if (universityId) {
      const university = await client
        .from('universities')
        .select('timezone')
        .eq('id', universityId)
        .maybeSingle();
      if (university.error) throw university.error;
      timezone = university.data?.timezone ?? timezone;
    }
    const created = notification.created_at ? new Date(notification.created_at) : new Date();
    if (isQuiet(settings, timezone, Number.isNaN(created.getTime()) ? new Date() : created))
      return false;
  }
  return true;
}
