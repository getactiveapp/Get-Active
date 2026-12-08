import { describe, expect, it } from '@jest/globals';

import type { Event } from '@/types/database';

import { FEATURED_LIMIT, homeCarousel } from '../featured';

function ev(id: string, going = 0): Event {
  return { id, going_count: going, starts_at: `2026-12-1${id.length}T00:00:00Z` } as Event;
}

describe('homeCarousel', () => {
  it('uses admin-featured events when there are any', () => {
    const r = homeCarousel([ev('f1')], [ev('p', 200)], [ev('r')], [ev('u')]);
    expect(r).toEqual({ source: 'featured', events: [ev('f1')], featuredIds: ['f1'] });
  });

  it('falls back to popular (100+), then recommended, then busy, then soonest, without repeats', () => {
    const popular = [ev('big', 150), ev('mid', 20), ev('none', 0)];
    const recommended = [ev('rec'), ev('big', 150)];
    const upcoming = [ev('soon'), ev('rec')];
    const r = homeCarousel([], popular, recommended, upcoming);
    expect(r.source).toBe('picks');
    expect(r.events.map((e) => e.id)).toEqual(['big', 'rec', 'mid', 'soon']);
  });

  it('adds organization-hosted events to the admin-featured ones, soonest first, without repeats', () => {
    const featured = [ev('f2'), ev('f1')];
    const orgEvents = [ev('o1'), ev('f1')];
    const r = homeCarousel(featured, [], [], [], FEATURED_LIMIT, orgEvents);
    expect(r.source).toBe('featured');
    expect(r.events.map((e) => e.id).sort()).toEqual(['f1', 'f2', 'o1']);
    expect(r.featuredIds.sort()).toEqual(['f1', 'f2']);
  });

  it('shows organization-hosted events in the carousel even when nothing is featured', () => {
    const r = homeCarousel([], [ev('p', 200)], [], [ev('u')], FEATURED_LIMIT, [ev('o1')]);
    expect(r).toEqual({ source: 'featured', events: [ev('o1')], featuredIds: [] });
  });

  it('caps the carousel and stays empty only when there are no events at all', () => {
    const many = Array.from({ length: 10 }, (_, i) => ev(`u${i}`));
    expect(homeCarousel([], [], [], many).events).toHaveLength(FEATURED_LIMIT);
    expect(homeCarousel([], [], [], []).events).toEqual([]);
  });
});
