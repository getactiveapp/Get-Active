import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { signedUrl } from '@/lib/signed-url';
import { supabase } from '@/lib/supabase';
import type { Event, TablesInsert, TablesUpdate } from '@/types/database';

export const EVENTS_PAGE_SIZE = 20;
export const EVENT_IMAGE_BUCKET = 'event-images';
/** Cover images are resized to this width before upload (spec §50). */
export const EVENT_IMAGE_WIDTH = 1280;

export type EventSort = 'soonest' | 'popular';
export type EventCategory = Event['category'];

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export interface EventSearch {
  query?: string;
  category?: string | null;
  after?: string;
  before?: string;
  sort?: EventSort;
  offset?: number;
  limit?: number;
  /** Interest keys: match events tagged with any of them. */
  tags?: string[];
}

/** public.search_events(): published, upcoming events at your university (RLS applies). */
export async function searchEvents(search: EventSearch = {}): Promise<Event[]> {
  const { data, error } = await client().rpc('search_events', {
    p_query: search.query?.trim() || undefined,
    p_category: search.category ?? undefined,
    p_starts_after: search.after,
    p_starts_before: search.before,
    p_sort: search.sort ?? 'soonest',
    p_limit: search.limit ?? EVENTS_PAGE_SIZE,
    p_offset: search.offset ?? 0,
    p_tags: search.tags?.length ? search.tags : undefined,
  });
  if (error) throw error;
  return data;
}

/** public.recommended_events(): matched to your interests and past events. */
export async function recommendedEvents(limit = 10): Promise<Event[]> {
  const { data, error } = await client().rpc('recommended_events', { p_limit: limit });
  if (error) throw error;
  return data;
}

export async function getEvent(id: string): Promise<Event | null> {
  const { data, error } = await client().from('events').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

export async function isRegistered(eventId: string, userId: string): Promise<boolean> {
  const { data, error } = await client()
    .from('event_registrations')
    .select('event_id')
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** "Register" or "I'm Going". The database checks status, capacity and permissions. */
export async function registerForEvent(event: Pick<Event, 'id' | 'university_id'>, userId: string) {
  const { error } = await client()
    .from('event_registrations')
    .insert({ event_id: event.id, user_id: userId, university_id: event.university_id });
  // Already registered (e.g. a double tap or another device): the outcome is the same.
  if (error && error.code !== '23505') throw error;
}

export async function cancelRegistration(eventId: string, userId: string) {
  const { error } = await client()
    .from('event_registrations')
    .delete()
    .eq('event_id', eventId)
    .eq('user_id', userId);
  if (error) throw error;
}

/** Events you registered for (any status, including cancelled), newest first. */
export async function listMyRegistrations(userId: string): Promise<Event[]> {
  const { data, error } = await client()
    .from('event_registrations')
    .select('created_at, event:events(*)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data.flatMap((row) => (row.event ? [row.event] : []));
}

/** Events you created (drafts included). */
export async function listHostedEvents(userId: string): Promise<Event[]> {
  const { data, error } = await client()
    .from('events')
    .select('*')
    .eq('created_by', userId)
    .order('starts_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data;
}

export type EventFields = Pick<
  TablesInsert<'events'>,
  | 'title'
  | 'description'
  | 'category'
  | 'tags'
  | 'starts_at'
  | 'ends_at'
  | 'location_name'
  | 'location_address'
  | 'location_latitude'
  | 'location_longitude'
  | 'capacity'
  | 'registration_required'
  | 'ticket_url'
  | 'share_with_other_campuses'
  | 'alumni_event'
  | 'reunion_class_year'
  | 'song_track_id'
  | 'song_name'
  | 'song_artist'
  | 'song_artwork_url'
  | 'song_preview_url'
  | 'song_apple_music_url'
  | 'song_spotify_url'
  | 'song_youtube_music_url'
>;

export async function createEvent(
  fields: EventFields,
  owner: { userId: string; universityId: string; organizationId?: string | null },
  publish: boolean,
): Promise<Event> {
  const { data, error } = await client()
    .from('events')
    .insert({
      ...fields,
      created_by: owner.userId,
      university_id: owner.universityId,
      // Hosting organization (managers only; checked by the database, fixed after creation).
      organization_id: owner.organizationId ?? null,
      status: publish ? 'published' : 'draft',
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateEvent(id: string, changes: TablesUpdate<'events'>): Promise<Event> {
  const { data, error } = await client()
    .from('events')
    .update(changes)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export function publishEvent(id: string) {
  return updateEvent(id, { status: 'published' });
}

export function cancelEvent(id: string, reason: string) {
  return updateEvent(id, { status: 'cancelled', cancellation_reason: reason.trim() || null });
}

/** Drafts only (published events are cancelled so people going are told). */
export async function deleteDraft(event: Pick<Event, 'id' | 'image_path'>) {
  const c = client();
  if (event.image_path) {
    const { error: removeError } = await c.storage
      .from(EVENT_IMAGE_BUCKET)
      .remove([event.image_path]);
    if (removeError) throw removeError;
  }
  const { error } = await c.from('events').delete().eq('id', event.id);
  if (error) throw error;
}

export function eventImagePath(
  event: Pick<Event, 'id' | 'university_id'>,
  now: number = Date.now(),
): string {
  return `${event.university_id}/${event.id}/${now}.jpg`;
}

/** Resizes, uploads, points the event at the new image, then removes the old one. */
export async function uploadEventImage(
  event: Pick<Event, 'id' | 'university_id' | 'image_path'>,
  localUri: string,
): Promise<string> {
  const rendered = await ImageManipulator.manipulate(localUri)
    .resize({ width: EVENT_IMAGE_WIDTH })
    .renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  const body = await (await fetch(saved.uri)).arrayBuffer();

  const c = client();
  const path = eventImagePath(event);
  const { error: uploadError } = await c.storage
    .from(EVENT_IMAGE_BUCKET)
    .upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (uploadError) throw uploadError;
  const { error: updateError } = await c
    .from('events')
    .update({ image_path: path })
    .eq('id', event.id);
  if (updateError) {
    await c.storage.from(EVENT_IMAGE_BUCKET).remove([path]);
    throw updateError;
  }
  if (event.image_path && event.image_path !== path) {
    const { error: removeError } = await c.storage
      .from(EVENT_IMAGE_BUCKET)
      .remove([event.image_path]);
    if (removeError) throw removeError;
  }
  return path;
}

export async function removeEventImage(event: Pick<Event, 'id' | 'image_path'>) {
  if (!event.image_path) return;
  const c = client();
  const { error } = await c.from('events').update({ image_path: null }).eq('id', event.id);
  if (error) throw error;
  const { error: removeError } = await c.storage
    .from(EVENT_IMAGE_BUCKET)
    .remove([event.image_path]);
  if (removeError) throw removeError;
}

export function eventImageUrl(path: string): Promise<string> {
  return signedUrl(EVENT_IMAGE_BUCKET, path);
}
