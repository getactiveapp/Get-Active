import { supabase } from '@/lib/supabase';
import type { AccountType, UniversityAnnouncement } from '@/types/database';

import { parseAdminAnnouncements, type AdminAnnouncement } from './parse';

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

/** Announcements meant for the signed-in member (RLS), newest first. */
export async function listAnnouncements(limit = 50): Promise<UniversityAnnouncement[]> {
  const { data, error } = await client()
    .from('university_announcements')
    .select('*')
    .is('withdrawn_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function fetchAnnouncement(id: string): Promise<UniversityAnnouncement | null> {
  const { data, error } = await client()
    .from('university_announcements')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function sendAnnouncement(
  title: string,
  body: string,
  audience: AccountType[],
): Promise<{ id: string; recipients: number }> {
  const { data, error } = await client().rpc('send_university_announcement', {
    p_title: title.trim(),
    p_body: body.trim(),
    p_audience: audience,
  });
  if (error) throw error;
  const o = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    id: typeof o.id === 'string' ? o.id : '',
    recipients: typeof o.recipients === 'number' ? o.recipients : 0,
  };
}

export async function withdrawAnnouncement(id: string, reason: string): Promise<void> {
  const { error } = await client().rpc('withdraw_university_announcement', {
    p_id: id,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function listAdminAnnouncements(): Promise<AdminAnnouncement[]> {
  const { data, error } = await client().rpc('admin_announcements', { p_limit: 30 });
  if (error) throw error;
  return parseAdminAnnouncements(data);
}
