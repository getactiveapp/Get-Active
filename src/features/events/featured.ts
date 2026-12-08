import { supabase } from '@/lib/supabase';
import type { Event } from '@/types/database';

import { isPopular } from './status';

/** Home carousel size. */
export const FEATURED_LIMIT = 6;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

/**
 * Events a University Admin featured (public.event_features). RLS on events
 * applies to the embedded rows, so alumni only get school events.
 */
export async function listFeaturedEvents(limit = 10): Promise<Event[]> {
  const { data, error } = await client()
    .from('event_features')
    .select('featured_at, event:events!inner(*)')
    .eq('event.status', 'published')
    .gt('event.ends_at', new Date().toISOString())
    .order('featured_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data
    .map((row) => row.event)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
}

export async function isEventFeatured(eventId: string): Promise<boolean> {
  const { data, error } = await client()
    .from('event_features')
    .select('event_id')
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** University Admins only; the database enforces it and writes the audit record. */
export async function setEventFeatured(
  event: Pick<Event, 'id' | 'university_id'>,
  featured: boolean,
): Promise<void> {
  const c = client();
  // The database overwrites university_id, featured_by and featured_at.
  const { error } = featured
    ? await c
        .from('event_features')
        .insert({ event_id: event.id, university_id: event.university_id })
    : await c.from('event_features').delete().eq('event_id', event.id);
  // Already featured (double tap / another admin): same outcome.
  if (error && error.code !== '23505') throw error;
}

export type FeaturedSource = 'featured' | 'picks';

/**
 * Upcoming published events hosted by an organization (events.organization_id).
 * RLS on events applies, so Alumni / Active Alum only get school events.
 */
export async function listUpcomingOrganizationEvents(limit = 20): Promise<Event[]> {
  const { data, error } = await client()
    .from('events')
    .select('*')
    .not('organization_id', 'is', null)
    .eq('status', 'published')
    .gt('ends_at', new Date().toISOString())
    .order('starts_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  return data.filter((e) => e.organization_id != null);
}

/**
 * What the Home carousel shows. Admin picks win; with none, fall back to the
 * most popular upcoming events plus your recommendations (popular first, then
 * recommended, then soonest), so Home is never empty while events exist.
 */
/**
 * Home carousel: every admin-featured event plus upcoming organization-hosted
 * events (marked with the organization's name on the card), soonest first and
 * without repeats. With neither, fall back to the picks below.
 */
export function homeCarousel(
  featured: Event[],
  popular: Event[],
  recommended: Event[],
  upcoming: Event[],
  limit = FEATURED_LIMIT,
  organizationEvents: Event[] = [],
): { source: FeaturedSource; events: Event[]; featuredIds: string[] } {
  if (featured.length || organizationEvents.length) {
    const seen = new Set<string>();
    const events = [...featured, ...organizationEvents]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
    return { source: 'featured', events, featuredIds: featured.map((e) => e.id) };
  }
  const seen = new Set<string>();
  const events: Event[] = [];
  const add = (list: Event[]) => {
    for (const e of list) {
      if (events.length >= limit) return;
      if (!seen.has(e.id)) {
        seen.add(e.id);
        events.push(e);
      }
    }
  };
  add(popular.filter(isPopular));
  add(recommended);
  add(popular.filter((e) => e.going_count > 0));
  add(upcoming);
  return { source: 'picks', events, featuredIds: [] };
}
