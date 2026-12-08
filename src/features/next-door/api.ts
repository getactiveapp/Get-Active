import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

import { type ExternalForm, type NearbyForm, type NextDoorRadius, parseTags } from './labels';

type Tables = Database['public']['Tables'];
export type NearbyUniversityRow = Tables['nearby_universities']['Row'];
export type ExternalEventRow = Tables['external_events']['Row'];

/** One row of next_door_universities(). Distance is null until both campuses have coordinates. */
export interface NearbyUniversity {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  latitude: number;
  longitude: number;
  website_url: string | null;
  linked_university_id: string | null;
  on_get_active: boolean;
  distance_miles: number | null;
  event_count: number;
}

export type NextDoorEventKind = 'shared' | 'external';

/**
 * One row of next_door_events(): either a public event another Get Active school chose to
 * share with other campuses, or a listing a University Admin posted with a source link.
 */
export interface NextDoorEvent {
  kind: NextDoorEventKind;
  id: string;
  nearby_university_id: string;
  university_name: string;
  title: string;
  description: string;
  host_name: string;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  location_name: string;
  location_address: string | null;
  image_path: string | null;
  tags: string[];
  /** RSVPs for shared events; null for external listings (we can't know). */
  going_count: number | null;
  like_count: number;
  liked: boolean;
  source_url: string | null;
}

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v);

/** The schools in Next Door, with the viewer's filter applied by the database (null = all schools). */
export async function listNearbyUniversities(
  radiusMiles: NextDoorRadius = null,
): Promise<NearbyUniversity[]> {
  const { data, error } = await client().rpc('next_door_universities', {
    ...(radiusMiles === null ? {} : { p_radius_miles: radiusMiles }),
  });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    ...r,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    distance_miles: num(r.distance_miles),
    event_count: Number(r.event_count ?? 0),
  })) as NearbyUniversity[];
}

function toEvent(r: Record<string, unknown>): NextDoorEvent {
  return {
    ...(r as unknown as NextDoorEvent),
    tags: (r.tags as string[] | null) ?? [],
    going_count: num(r.going_count),
    like_count: Number(r.like_count ?? 0),
    liked: r.liked === true,
  };
}

export async function listNearbyEvents(
  nearbyId: string,
  radiusMiles: NextDoorRadius = null,
): Promise<NextDoorEvent[]> {
  const { data, error } = await client().rpc('next_door_events', {
    p_nearby_id: nearbyId,
    ...(radiusMiles === null ? {} : { p_radius_miles: radiusMiles }),
  });
  if (error) throw error;
  return (data ?? []).map((r) => toEvent(r));
}

export async function getNextDoorEvent(
  kind: NextDoorEventKind,
  id: string,
): Promise<NextDoorEvent | null> {
  const { data, error } = await client().rpc('next_door_events', {
    p_kind: kind,
    p_event_id: id,
  });
  if (error) throw error;
  const row = data?.[0];
  return row ? toEvent(row) : null;
}

/** Likes reuse the post-like rules: members with posts.interact who can see the event. */
export async function likeNextDoorEvent(
  event: Pick<NextDoorEvent, 'kind' | 'id'>,
  userId: string,
): Promise<void> {
  const target = event.kind === 'shared' ? { event_id: event.id } : { external_event_id: event.id };
  const { error } = await client()
    .from('event_likes')
    .insert({ ...target, user_id: userId });
  if (error && error.code !== '23505') throw error;
}

export async function unlikeNextDoorEvent(
  event: Pick<NextDoorEvent, 'kind' | 'id'>,
  userId: string,
): Promise<void> {
  const q = client().from('event_likes').delete().eq('user_id', userId);
  const { error } = await (event.kind === 'shared'
    ? q.eq('event_id', event.id)
    : q.eq('external_event_id', event.id));
  if (error) throw error;
}

// --- University Admin tools (RLS: university.manage_settings) ----------------------------

export async function listManagedNearby(): Promise<NearbyUniversityRow[]> {
  const { data, error } = await client().from('nearby_universities').select('*').order('name');
  if (error) throw error;
  return data ?? [];
}

export async function getManagedNearby(id: string): Promise<NearbyUniversityRow | null> {
  const { data, error } = await client()
    .from('nearby_universities')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Other schools on Get Active, so an admin can link a neighbor and show its shared events. */
export async function listOtherGetActiveUniversities(myUniversityId: string) {
  const { data, error } = await client()
    .from('universities')
    .select('id, name')
    .eq('is_active', true)
    .neq('id', myUniversityId)
    .order('name');
  if (error) throw error;
  return data ?? [];
}

export function nearbyFormFrom(row: NearbyUniversityRow | null): NearbyForm {
  return {
    name: row?.name ?? '',
    city: row?.city ?? '',
    state: row?.state ?? '',
    latitude: row ? String(row.latitude) : '',
    longitude: row ? String(row.longitude) : '',
    websiteUrl: row?.website_url ?? '',
  };
}

export async function saveNearby(
  form: NearbyForm,
  linkedUniversityId: string | null,
  target: { id: string } | { universityId: string },
): Promise<NearbyUniversityRow> {
  const fields = {
    name: form.name.trim(),
    city: form.city.trim() || null,
    state: form.state.trim() || null,
    latitude: Number(form.latitude.trim()),
    longitude: Number(form.longitude.trim()),
    website_url: form.websiteUrl.trim() || null,
    linked_university_id: linkedUniversityId,
  };
  const c = client();
  const { data, error } =
    'id' in target
      ? await c.from('nearby_universities').update(fields).eq('id', target.id).select('*').single()
      : await c
          .from('nearby_universities')
          .insert({ ...fields, university_id: target.universityId })
          .select('*')
          .single();
  if (error) throw error;
  return data;
}

export async function deleteNearby(id: string): Promise<void> {
  const { data, error } = await client()
    .from('nearby_universities')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('That school was already removed.');
}

export async function listExternalEvents(nearbyId: string): Promise<ExternalEventRow[]> {
  const { data, error } = await client()
    .from('external_events')
    .select('*')
    .eq('nearby_university_id', nearbyId)
    .is('cancelled_at', null)
    .gte('ends_at', new Date().toISOString())
    .order('starts_at');
  if (error) throw error;
  return data ?? [];
}

export async function getExternalEvent(id: string): Promise<ExternalEventRow | null> {
  const { data, error } = await client()
    .from('external_events')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export function externalFormFrom(row: ExternalEventRow | null): ExternalForm {
  return {
    title: row?.title ?? '',
    description: row?.description ?? '',
    hostName: row?.host_name ?? '',
    locationName: row?.location_name ?? '',
    locationAddress: row?.location_address ?? '',
    tags: (row?.tags ?? []).join(', '),
    sourceUrl: row?.source_url ?? '',
  };
}

export async function saveExternalEvent(
  form: ExternalForm,
  when: { startsAt: Date; endsAt: Date },
  target: { id: string } | { universityId: string; nearbyId: string },
): Promise<ExternalEventRow> {
  const fields = {
    title: form.title.trim(),
    description: form.description.trim(),
    host_name: form.hostName.trim(),
    location_name: form.locationName.trim(),
    location_address: form.locationAddress.trim() || null,
    tags: parseTags(form.tags),
    source_url: form.sourceUrl.trim(),
    starts_at: when.startsAt.toISOString(),
    ends_at: when.endsAt.toISOString(),
  };
  const c = client();
  const { data, error } =
    'id' in target
      ? await c.from('external_events').update(fields).eq('id', target.id).select('*').single()
      : await c
          .from('external_events')
          .insert({
            ...fields,
            university_id: target.universityId,
            nearby_university_id: target.nearbyId,
          })
          .select('*')
          .single();
  if (error) throw error;
  return data;
}

/** Cancelled listings disappear from Next Door and can't be restored (guard trigger). */
export async function cancelExternalEvent(id: string): Promise<void> {
  const { data, error } = await client()
    .from('external_events')
    .update({ cancelled_at: new Date().toISOString() })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('That listing was already removed.');
}
