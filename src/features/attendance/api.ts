import { supabase } from '@/lib/supabase';
import type {
  Database,
  Event,
  EventAttendance,
  EventGeofence,
  EventManualCheckIn,
  Profile,
  TablesInsert,
} from '@/types/database';

import type { Fix } from './geo';
import {
  isCheckInOutcome,
  isManualOutcome,
  type CheckInResult,
  type ManualOutcome,
  type ManualReason,
} from './outcomes';

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export async function getGeofence(eventId: string): Promise<EventGeofence | null> {
  const { data, error } = await client()
    .from('event_geofences')
    .select('*')
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export interface GeofenceInput {
  latitude: number;
  longitude: number;
  radius_m: number;
  opens_minutes_before: number;
}

/** Hosts only (RLS). The database stamps the university and who changed it. */
export async function saveGeofence(
  eventId: string,
  input: GeofenceInput,
  exists: boolean,
): Promise<void> {
  const c = client();
  const { error } = exists
    ? await c.from('event_geofences').update(input).eq('event_id', eventId)
    : await c
        .from('event_geofences')
        // university_id is set by the database trigger and clients have no insert
        // grant on it, so it is deliberately left out of the payload.
        .insert({ event_id: eventId, ...input } as TablesInsert<'event_geofences'>);
  if (error) throw error;
}

export async function removeGeofence(eventId: string): Promise<void> {
  const { error } = await client().from('event_geofences').delete().eq('event_id', eventId);
  if (error) throw error;
}

/**
 * I'm Here. The database checks everything and returns an outcome. `source` only
 * records whether the member tapped the button ('app') or the phone checked them
 * in on arrival ('background'); the checks are identical.
 */
export interface EventDoorCode {
  code: string;
  periodSec: number;
  expiresAt: string;
  secondsRemaining: number;
  serverNow: string;
}

/** Hosts, authorized org managers, and Owners only (enforced server-side). */
export async function getEventDoorCode(eventId: string): Promise<EventDoorCode> {
  const { data, error } = await client().rpc('get_event_door_code', {
    p_event_id: eventId,
  });
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new Error('Door code unavailable');
  return {
    code: row.code,
    periodSec: row.period_sec,
    expiresAt: row.expires_at,
    secondsRemaining: row.seconds_remaining,
    serverNow: row.server_now,
  };
}

export async function checkIn(
  eventId: string,
  fix: Fix,
  source: 'app' | 'background' = 'app',
  doorCode?: string | null,
): Promise<CheckInResult> {
  const payload = {
    p_event_id: eventId,
    p_latitude: fix.latitude,
    p_longitude: fix.longitude,
    // No accuracy reported → the server treats it as an unusable fix.
    p_accuracy_m: fix.accuracy ?? 100000,
    p_mocked: fix.mocked,
    p_source: source,
    ...(doorCode !== undefined ? { p_door_code: doorCode } : {}),
  };
  const { data, error } = await client().rpc('check_in', payload);
  if (error) throw error;
  const row = data[0];
  if (!row || !isCheckInOutcome(row.outcome)) throw new Error('Unexpected check-in response');
  return {
    outcome: row.outcome,
    distanceM: row.distance_m,
    radiusM: row.radius_m,
    checkedInAt: row.checked_in_at,
  };
}

export async function getMyAttendance(
  eventId: string,
  userId: string,
): Promise<EventAttendance | null> {
  const { data, error } = await client()
    .from('event_attendance')
    .select('*')
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export type AttendanceWithEvent = EventAttendance & { event: Event | null };

/** Your attendance history, newest first. */
export async function listMyAttendance(userId: string): Promise<AttendanceWithEvent[]> {
  const { data, error } = await client()
    .from('event_attendance')
    .select('*, event:events(*)')
    .eq('user_id', userId)
    .order('checked_in_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return data;
}

export type Attendee = EventAttendance & {
  attendee: Pick<Profile, 'id' | 'display_name' | 'avatar_path'> | null;
};

/** Everyone checked in to an event (hosts, and staff with attendance.view_university). */
export async function listEventAttendance(eventId: string): Promise<Attendee[]> {
  const { data, error } = await client()
    .from('event_attendance')
    .select('*, attendee:profiles!event_attendance_user_id_fkey(id, display_name, avatar_path)')
    .eq('event_id', eventId)
    .order('checked_in_at', { ascending: true });
  if (error) throw error;
  return data;
}

/** University Admins only (checked by the database). */
export async function revokeAttendance(attendanceId: string, reason: string): Promise<void> {
  const { error } = await client().rpc('revoke_attendance', {
    p_attendance_id: attendanceId,
    p_reason: reason,
  });
  if (error) throw error;
}

export interface ManualCheckInInput {
  eventId: string;
  fullName: string;
  classYear: number;
  studentEmail: string;
  reason: ManualReason;
}

/**
 * For phones with no usable location. Creates a *pending* record that a University
 * Admin approves or rejects; it never counts as verified on its own.
 */
export async function manualCheckIn(
  input: ManualCheckInInput,
): Promise<{ outcome: ManualOutcome; attendanceId: string | null }> {
  const { data, error } = await client().rpc('manual_check_in', {
    p_event_id: input.eventId,
    p_full_name: input.fullName,
    p_class_year: input.classYear,
    p_student_email: input.studentEmail,
    p_reason: input.reason,
  });
  if (error) throw error;
  const row = data[0];
  if (!row || !isManualOutcome(row.outcome)) throw new Error('Unexpected check-in response');
  return { outcome: row.outcome, attendanceId: row.attendance_id };
}

/** What the member typed in the manual form (only they and University Admins can read it). */
export async function getMyManualDetails(attendanceId: string): Promise<EventManualCheckIn | null> {
  const { data, error } = await client()
    .from('event_manual_check_ins')
    .select('*')
    .eq('attendance_id', attendanceId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export type PendingManualCheckIn =
  Database['public']['Functions']['list_pending_manual_attendance']['Returns'][number];

/** University Admins only (the database returns nothing to anyone else). */
export async function listPendingManualCheckIns(): Promise<PendingManualCheckIn[]> {
  const { data, error } = await client().rpc('list_pending_manual_attendance');
  if (error) throw error;
  return data;
}

/** University Admins only (checked by the database). A reason is required to reject. */
export async function reviewManualCheckIn(
  attendanceId: string,
  approve: boolean,
  note?: string,
): Promise<void> {
  const { error } = await client().rpc('review_manual_attendance', {
    p_attendance_id: attendanceId,
    p_approve: approve,
    p_note: note,
  });
  if (error) throw error;
}

export interface AutoCheckInTarget {
  eventId: string;
  startsAt: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

/**
 * Events the signed-in member is going to that have a check-in area, haven't ended,
 * start within a week, and have no verified or removed attendance record yet (a pending
 * manual request still counts, so a good GPS arrival can upgrade it). These are the only places
 * the phone is asked to watch for.
 */
export async function listAutoCheckInTargets(
  userId: string,
  now: Date = new Date(),
): Promise<AutoCheckInTarget[]> {
  const c = client();
  const { data: regs, error } = await c
    .from('event_registrations')
    .select('event_id, event:events(id, status, starts_at, ends_at, require_door_code)')
    .eq('user_id', userId);
  if (error) throw error;
  const horizon = now.getTime() + 7 * 86400000;
  const upcoming = regs
    .flatMap((r) => (r.event ? [r.event] : []))
    .filter(
      (e) =>
        e.status === 'published' &&
        !e.require_door_code &&
        new Date(e.ends_at).getTime() > now.getTime() &&
        new Date(e.starts_at).getTime() < horizon,
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  if (upcoming.length === 0) return [];
  const ids = upcoming.map((e) => e.id);
  const [{ data: fences, error: fenceErr }, { data: done, error: doneErr }] = await Promise.all([
    c.from('event_geofences').select('event_id, latitude, longitude, radius_m').in('event_id', ids),
    c
      .from('event_attendance')
      .select('event_id')
      .eq('user_id', userId)
      .neq('status', 'pending')
      .in('event_id', ids),
  ]);
  if (fenceErr) throw fenceErr;
  if (doneErr) throw doneErr;
  const checked = new Set(done.map((r) => r.event_id));
  const byEvent = new Map(fences.map((f) => [f.event_id, f]));
  return upcoming.flatMap((e) => {
    const f = byEvent.get(e.id);
    if (!f || checked.has(e.id)) return [];
    return [
      {
        eventId: e.id,
        startsAt: e.starts_at,
        latitude: f.latitude,
        longitude: f.longitude,
        radiusM: f.radius_m,
      },
    ];
  });
}
