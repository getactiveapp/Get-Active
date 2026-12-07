import { supabase } from '@/lib/supabase';
import type {
  Event,
  EventAttendance,
  EventGeofence,
  Profile,
  TablesInsert,
} from '@/types/database';

import type { Fix } from './geo';
import { isCheckInOutcome, type CheckInResult } from './outcomes';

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

/** I'm Here. The database checks everything and returns an outcome. */
export async function checkIn(eventId: string, fix: Fix): Promise<CheckInResult> {
  const { data, error } = await client().rpc('check_in', {
    p_event_id: eventId,
    p_latitude: fix.latitude,
    p_longitude: fix.longitude,
    // No accuracy reported → the server treats it as an unusable fix.
    p_accuracy_m: fix.accuracy ?? 100000,
    p_mocked: fix.mocked,
  });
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
