import { describe, expect, it } from '@jest/globals';

import type { Event } from '@/types/database';

import { FEATURED_LIMIT, homeCarousel } from '../featured';

function ev(id: string, going = 0): Event {
  return { id, going_count: going, starts_at: `2026-12-1${id.length}T00:00:00Z` } as Event;
}

describe('homeCarousel', () => {
  it('uses admin-featured events when there are any', () => {
    const r = homeCarousel([ev('f1')], [ev('p', 200)], [ev('r')], [ev('u')]);
    expect(r).toEqual({ source: 'featured', events: [ev('f1')] });
  });

  it('falls back to popular (100+), then recommended, then busy, then soonest, without repeats', () => {
    const popular = [ev('big', 150), ev('mid', 20), ev('none', 0)];
    const recommended = [ev('rec'), ev('big', 150)];
    const upcoming = [ev('soon'), ev('rec')];
    const r = homeCarousel([], popular, recommended, upcoming);
    expect(r.source).toBe('picks');
    expect(r.events.map((e) => e.id)).toEqual(['big', 'rec', 'mid', 'soon']);
  });

  it('caps the carousel and stays empty only when there are no events at all', () => {
    const many = Array.from({ length: 10 }, (_, i) => ev(`u${i}`));
    expect(homeCarousel([], [], [], many).events).toHaveLength(FEATURED_LIMIT);
    expect(homeCarousel([], [], [], []).events).toEqual([]);
  });
});
