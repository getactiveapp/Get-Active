import { supabase } from '@/lib/supabase';
import type { Notification, NotificationCategory, NotificationPreference } from '@/types/database';

export const NOTIFICATIONS_PAGE_SIZE = 30;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export async function listNotifications(
  before?: string,
  limit: number = NOTIFICATIONS_PAGE_SIZE,
): Promise<Notification[]> {
  let query = client()
    .from('notifications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (before) query = query.lt('created_at', before);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function countUnread(): Promise<number> {
  const { count, error } = await client()
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .is('read_at', null);
  if (error) throw error;
  return count ?? 0;
}

export async function recentUnreadNotifications(limit = 5): Promise<Notification[]> {
  const { data, error } = await client()
    .from('notifications')
    .select('*')
    .is('read_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function markRead(id: string): Promise<void> {
  const { error } = await client()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id)
    .is('read_at', null);
  if (error) throw error;
}

export async function markAllRead(): Promise<number> {
  const { data, error } = await client().rpc('mark_all_notifications_read');
  if (error) throw error;
  return data;
}

export async function deleteNotification(id: string): Promise<void> {
  const { error } = await client().from('notifications').delete().eq('id', id);
  if (error) throw error;
}

export async function loadPreferences(): Promise<NotificationPreference[]> {
  const { data, error } = await client().from('notification_preferences').select('*');
  if (error) throw error;
  return data;
}

export async function setPreference(
  userId: string,
  category: NotificationCategory,
  enabled: boolean,
): Promise<void> {
  const { error } = await client()
    .from('notification_preferences')
    .upsert({ user_id: userId, category, in_app_enabled: enabled });
  if (error) throw error;
}
