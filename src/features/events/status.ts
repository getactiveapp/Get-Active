import type { Event } from '@/types/database';

/** Going count at which an event is labeled "Popular". */
export const POPULAR_THRESHOLD = 25;

export type EventPhase = 'draft' | 'cancelled' | 'ended' | 'live' | 'upcoming';

export function eventPhase(
  event: Pick<Event, 'status' | 'starts_at' | 'ends_at'>,
  now: Date = new Date(),
): EventPhase {
  if (event.status === 'draft') return 'draft';
  if (event.status === 'cancelled') return 'cancelled';
  const t = now.getTime();
  if (new Date(event.ends_at).getTime() <= t) return 'ended';
  if (new Date(event.starts_at).getTime() <= t) return 'live';
  return 'upcoming';
}

export function spotsLeft(event: Pick<Event, 'capacity' | 'going_count'>): number | null {
  return event.capacity === null ? null : Math.max(event.capacity - event.going_count, 0);
}

/** Popularity indicator text (spec §19), e.g. "42 going · Popular" or "3 spots left". */
export function popularityText(event: Pick<Event, 'capacity' | 'going_count'>): string {
  const parts: string[] = [];
  if (event.going_count > 0) parts.push(`${event.going_count} going`);
  const left = spotsLeft(event);
  if (left === 0) parts.push('Full');
  else if (left !== null && left <= 10) parts.push(`${left} ${left === 1 ? 'spot' : 'spots'} left`);
  return parts.join(' · ');
}

export function isPopular(event: Pick<Event, 'going_count'>): boolean {
  return event.going_count >= POPULAR_THRESHOLD;
}

/** Label for the RSVP button: "Register" when the host requires it, otherwise "I'm Going". */
export function rsvpLabel(event: Pick<Event, 'registration_required'>): string {
  return event.registration_required ? 'Register' : 'I’m Going';
}
