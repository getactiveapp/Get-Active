import { supabase } from '@/lib/supabase';
import type {
  AccountType,
  AdminEventRow,
  AdminMemberRow,
  AttendanceCorrectionRow,
  AuditLogRow,
  University,
  UniversityEmailRule,
  UniversityOrganizationLimits,
  VerificationStatus,
} from '@/types/database';

import {
  parseMember,
  parseOverview,
  parseUniversityAnalytics,
  type AnalyticsPeriod,
  type DashboardOverview,
  type MemberDetails,
  type UniversityAnalytics,
} from './parse';

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export async function recordActivity(): Promise<void> {
  const { error } = await client().rpc('record_activity');
  if (error) throw error;
}

export async function fetchDashboardOverview(): Promise<DashboardOverview> {
  const { data, error } = await client().rpc('dashboard_overview');
  if (error) throw error;
  return parseOverview(data);
}

export async function fetchUniversityAnalytics(
  days: AnalyticsPeriod,
): Promise<UniversityAnalytics> {
  const { data, error } = await client().rpc('university_analytics', { p_days: days });
  if (error) throw error;
  return parseUniversityAnalytics(data);
}

export interface MemberFilters {
  search?: string;
  accountType?: AccountType | null;
  status?: VerificationStatus | null;
  adminsOnly?: boolean;
  offset?: number;
}

export const MEMBER_PAGE_SIZE = 30;

export async function listMembers(filters: MemberFilters = {}): Promise<AdminMemberRow[]> {
  const { data, error } = await client().rpc('admin_list_members', {
    p_search: filters.search?.trim() || undefined,
    p_account_type: filters.accountType ?? undefined,
    p_status: filters.status ?? undefined,
    p_admins_only: filters.adminsOnly ?? false,
    p_limit: MEMBER_PAGE_SIZE,
    p_offset: filters.offset ?? 0,
  });
  if (error) throw error;
  return data ?? [];
}

export async function getMember(userId: string): Promise<MemberDetails> {
  const { data, error } = await client().rpc('admin_member', { p_user_id: userId });
  if (error) throw error;
  return parseMember(data);
}

export async function setUniversityAdmin(userId: string, make: boolean, reason: string) {
  const { error } = await client().rpc('admin_set_university_admin', {
    p_user_id: userId,
    p_make: make,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function setAppOwner(userId: string, make: boolean, reason: string) {
  const { error } = await client().rpc('owner_set_app_owner', {
    p_user_id: userId,
    p_make: make,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function grantPermission(
  userId: string,
  permission: string,
  expiresAt: Date | null,
  reason: string,
) {
  const { error } = await client().rpc('admin_grant_permission', {
    p_user_id: userId,
    p_permission: permission,
    // Optional end date; the RPC accepts null for "no end date".
    p_expires_at: (expiresAt ? expiresAt.toISOString() : null) as string,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function revokePermission(grantId: string, reason: string) {
  const { error } = await client().rpc('admin_revoke_permission', {
    p_grant_id: grantId,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function changeAccountType(userId: string, accountType: AccountType, reason: string) {
  const { error } = await client().rpc('admin_change_account_type', {
    p_user_id: userId,
    p_account_type: accountType,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function setVerification(userId: string, verified: boolean, reason: string) {
  const { error } = await client().rpc('admin_set_verification', {
    p_user_id: userId,
    p_verified: verified,
    p_reason: reason,
  });
  if (error) throw error;
}

export const AUDIT_PAGE_SIZE = 40;

export async function listAuditLog(
  category: string | null,
  beforeId: number | null,
): Promise<AuditLogRow[]> {
  const { data, error } = await client().rpc('admin_audit_log', {
    p_category: category ?? undefined,
    p_before_id: beforeId ?? undefined,
    p_limit: AUDIT_PAGE_SIZE,
  });
  if (error) throw error;
  return data ?? [];
}

export type EventScope = 'upcoming' | 'past' | 'cancelled';
export const EVENT_PAGE_SIZE = 30;

export async function listUniversityEvents(
  scope: EventScope,
  search: string,
  offset: number,
): Promise<AdminEventRow[]> {
  const { data, error } = await client().rpc('admin_event_list', {
    p_scope: scope,
    p_search: search.trim() || undefined,
    p_limit: EVENT_PAGE_SIZE,
    p_offset: offset,
  });
  if (error) throw error;
  return data ?? [];
}

export async function reinstateAttendance(attendanceId: string, reason: string) {
  const { error } = await client().rpc('reinstate_attendance', {
    p_attendance_id: attendanceId,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function listAttendanceCorrections(
  eventId: string,
): Promise<AttendanceCorrectionRow[]> {
  const { data, error } = await client().rpc('attendance_corrections', { p_event_id: eventId });
  if (error) throw error;
  return data ?? [];
}

// ---------------------------------------------------------------------------
// University settings. University Admins write these tables through RLS; database
// triggers validate and audit every change (migration 4300).
// ---------------------------------------------------------------------------

export interface UniversitySettings {
  university: University;
  emailRules: UniversityEmailRule[];
  limits: UniversityOrganizationLimits | null;
}

export async function getUniversitySettings(universityId: string): Promise<UniversitySettings> {
  const c = client();
  const [u, rules, limits] = await Promise.all([
    c.from('universities').select('*').eq('id', universityId).single(),
    c
      .from('university_email_rules')
      .select('*')
      .eq('university_id', universityId)
      .order('account_type')
      .order('domain'),
    c
      .from('university_organization_limits')
      .select('*')
      .eq('university_id', universityId)
      .maybeSingle(),
  ]);
  if (u.error) throw u.error;
  if (rules.error) throw rules.error;
  if (limits.error) throw limits.error;
  return { university: u.data, emailRules: rules.data ?? [], limits: limits.data };
}

export type UniversityPatch = Partial<
  Pick<
    University,
    | 'name'
    | 'short_name'
    | 'city'
    | 'state'
    | 'timezone'
    | 'latitude'
    | 'longitude'
    | 'yard_boundary_m'
  >
>;

/** Throws if RLS silently matched no row (the caller can't manage settings). */
export async function updateUniversity(universityId: string, patch: UniversityPatch) {
  const { data, error } = await client()
    .from('universities')
    .update(patch)
    .eq('id', universityId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('You don’t have permission to change these settings.');
}

export interface EmailRuleInput {
  accountType: 'student' | 'faculty' | 'staff';
  domain: string;
  suffix: string | null;
  example: string;
}

export async function addEmailRule(universityId: string, input: EmailRuleInput) {
  const { error } = await client()
    .from('university_email_rules')
    .insert({
      university_id: universityId,
      account_type: input.accountType,
      domain: input.domain.trim().toLowerCase(),
      required_local_suffix: input.suffix?.trim().toLowerCase() || null,
      example: input.example.trim().toLowerCase(),
    });
  if (error) throw error;
}

export async function deleteEmailRule(ruleId: string) {
  const { data, error } = await client()
    .from('university_email_rules')
    .delete()
    .eq('id', ruleId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('You don’t have permission to remove this rule.');
}

export async function updateOrganizationLimits(
  universityId: string,
  maxOrganizations: number,
  maxOfficers: number,
) {
  const { data, error } = await client()
    .from('university_organization_limits')
    .update({
      max_organizations_per_active_member: maxOrganizations,
      max_officers_per_organization: maxOfficers,
    })
    .eq('university_id', universityId)
    .select('university_id');
  if (error) throw error;
  if (!data?.length) throw new Error('You don’t have permission to change these limits.');
}
