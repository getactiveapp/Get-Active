import { supabase } from '@/lib/supabase';
import type { NotificationCategory } from '@/types/database';

import { parsePushDeliverySummary, type PushDeliverySummary } from './parse';
import { DEFAULT_PUSH_SETTINGS, type PushSettings } from './settings';

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export async function loadPushSettings(): Promise<PushSettings> {
  const { data, error } = await client().from('notification_settings').select('*').maybeSingle();
  if (error) throw error;
  if (!data) return DEFAULT_PUSH_SETTINGS;
  return {
    push_enabled: data.push_enabled,
    quiet_hours_enabled: data.quiet_hours_enabled,
    quiet_start: data.quiet_start,
    quiet_end: data.quiet_end,
  };
}

export async function savePushSettings(userId: string, settings: PushSettings): Promise<void> {
  const { error } = await client()
    .from('notification_settings')
    .upsert({ user_id: userId, ...settings });
  if (error) throw error;
}

export async function setPushPreference(
  userId: string,
  category: NotificationCategory,
  enabled: boolean,
): Promise<void> {
  const { error } = await client()
    .from('notification_preferences')
    .upsert({ user_id: userId, category, push_enabled: enabled });
  if (error) throw error;
}

export async function registerPushToken(token: string, platform: 'ios' | 'android'): Promise<void> {
  const { error } = await client().rpc('register_push_token', {
    p_token: token,
    p_platform: platform,
  });
  if (error) throw error;
}

export async function unregisterPushToken(token: string): Promise<void> {
  const { error } = await client().rpc('unregister_push_token', { p_token: token });
  if (error) throw error;
}

export async function fetchPushDeliverySummary(days: number): Promise<PushDeliverySummary> {
  const { data, error } = await client().rpc('admin_push_delivery_summary', { p_days: days });
  if (error) throw error;
  return parsePushDeliverySummary(data);
}
