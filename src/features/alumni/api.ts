import { supabase } from '@/lib/supabase';
import type {
  AdminAlumniMembershipRow,
  AlumniMembership,
  AlumniNetworkRow,
  AlumniProfile,
} from '@/types/database';

import type { AlumniProfileFields } from './form';
import type { IndustryKey } from './labels';
import {
  parseAlumniAnalytics,
  parseAlumniHub,
  type AlumniAnalytics,
  type AlumniAnalyticsPeriod,
  type AlumniHub,
} from './parse';

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export async function fetchAlumniHub(): Promise<AlumniHub> {
  const { data, error } = await client().rpc('alumni_hub');
  if (error) throw error;
  return parseAlumniHub(data);
}

export async function fetchMyAlumniProfile(userId: string): Promise<AlumniProfile | null> {
  const { data, error } = await client()
    .from('alumni_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Creates or updates the member's own alumni profile. The database sets the school. */
export async function saveAlumniProfile(
  owner: { userId: string; universityId: string },
  fields: AlumniProfileFields,
): Promise<AlumniProfile> {
  const { data, error } = await client()
    .from('alumni_profiles')
    .upsert(
      { user_id: owner.userId, university_id: owner.universityId, ...fields },
      { onConflict: 'user_id' },
    )
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export interface NetworkFilters {
  search?: string;
  classYear?: number | null;
  industry?: IndustryKey | null;
  offset?: number;
}

export const NETWORK_PAGE_SIZE = 30;

export async function fetchAlumniNetwork(
  filters: NetworkFilters = {},
): Promise<AlumniNetworkRow[]> {
  const { data, error } = await client().rpc('alumni_network', {
    p_search: filters.search?.trim() || undefined,
    p_class_year: filters.classYear ?? undefined,
    p_industry: filters.industry ?? undefined,
    p_limit: NETWORK_PAGE_SIZE,
    p_offset: filters.offset ?? 0,
  });
  if (error) throw error;
  return data ?? [];
}

/** The member's own Active Alum memberships, newest first (RLS: own rows only). */
export async function fetchMyMemberships(userId: string): Promise<AlumniMembership[]> {
  const { data, error } = await client()
    .from('alumni_memberships')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  return data ?? [];
}

/** A member's memberships for University Admins (RLS: users.manage at the school). */
export async function fetchMemberMemberships(userId: string): Promise<AlumniMembership[]> {
  return fetchMyMemberships(userId);
}

export async function fetchAlumniAnalytics(days: AlumniAnalyticsPeriod): Promise<AlumniAnalytics> {
  const { data, error } = await client().rpc('alumni_engagement_analytics', { p_days: days });
  if (error) throw error;
  return parseAlumniAnalytics(data);
}

export async function listAlumniMemberships(
  includeEnded: boolean,
): Promise<AdminAlumniMembershipRow[]> {
  const { data, error } = await client().rpc('admin_alumni_memberships', {
    p_include_ended: includeEnded,
  });
  if (error) throw error;
  return data ?? [];
}

/** University Admins: start (or end) a complimentary Active Alum membership. */
export async function setActiveAlum(
  userId: string,
  active: boolean,
  endsAt: Date | null,
  reason: string,
): Promise<void> {
  const { error } = await client().rpc('admin_set_active_alum', {
    p_user_id: userId,
    p_active: active,
    // Optional end date; the RPC accepts null for "no end date".
    p_ends_at: (endsAt ? endsAt.toISOString() : null) as string,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

/** Is a membership current right now (mirrors private.has_current_alumni_membership)? */
export function isCurrentMembership(
  m: Pick<AlumniMembership, 'status' | 'starts_at' | 'ends_at'>,
  now: Date = new Date(),
): boolean {
  return (
    m.status === 'active' &&
    new Date(m.starts_at).getTime() <= now.getTime() &&
    (m.ends_at === null || new Date(m.ends_at).getTime() > now.getTime())
  );
}
