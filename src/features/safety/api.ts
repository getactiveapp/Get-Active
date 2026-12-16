import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

import { type AccountStanding, type ModerationAction, parseStanding } from './labels';

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

// Server side: public.moderate_report, moderation_suspend_member, moderation_lift_suspension,
// moderation_suspensions, my_account_standing, export_my_data (migrations 5500-5700).

export async function moderateReport(
  reportId: string,
  action: ModerationAction,
  note: string,
  suspendDays: number | null,
): Promise<number> {
  const { data, error } = await client().rpc('moderate_report', {
    p_report_id: reportId,
    p_action: action,
    p_note: note.trim() || undefined,
    p_suspend_days: suspendDays ?? undefined,
  });
  if (error) throw error;
  return data ?? 0;
}

export async function suspendMember(userId: string, days: number, reason: string) {
  const { data, error } = await client().rpc('moderation_suspend_member', {
    p_user_id: userId,
    p_days: days,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data;
}

export async function liftSuspension(suspensionId: string, note: string) {
  const { error } = await client().rpc('moderation_lift_suspension', {
    p_suspension_id: suspensionId,
    p_note: note.trim(),
  });
  if (error) throw error;
}

export type Suspension =
  Database['public']['Functions']['moderation_suspensions']['Returns'][number];

export async function listSuspensions(includeEnded = false): Promise<Suspension[]> {
  const { data, error } = await client().rpc('moderation_suspensions', {
    p_include_ended: includeEnded,
  });
  if (error) throw error;
  return data ?? [];
}

export async function getAccountStanding(): Promise<AccountStanding> {
  const { data, error } = await client().rpc('my_account_standing');
  if (error) throw error;
  return parseStanding(data);
}

/** Everything Get Active keeps about the signed-in member, as JSON (5 a day). */
export async function exportMyData(): Promise<Record<string, unknown>> {
  const { data, error } = await client().rpc('export_my_data');
  if (error) throw error;
  return (data ?? {}) as Record<string, unknown>;
}
