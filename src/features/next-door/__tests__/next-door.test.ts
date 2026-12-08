import { describe, expect, it } from '@jest/globals';

import {
  NEXT_DOOR_FILTERS,
  NEXT_DOOR_RADII,
  distanceLabel,
  isHttpsUrl,
  nearbySummary,
  parseTags,
  radiusLabel,
  universityInitial,
  validateExternalForm,
  validateNearbyForm,
} from '@/features/next-door/labels';

describe('Next Door labels', () => {
  it('formats distance and counts like the design', () => {
    expect(distanceLabel(0.6)).toBe('0.6 miles away');
    expect(distanceLabel(1)).toBe('1 mile away');
    expect(distanceLabel(null)).toBeNull();
    expect(nearbySummary(2.14, 12)).toBe('2.1 miles away · 12 events');
    expect(nearbySummary(null, 1)).toBe('1 event');
  });

  it('offers All schools (default) or 10, 25, 50 and 100 miles', () => {
    expect([...NEXT_DOOR_RADII]).toEqual([10, 25, 50, 100]);
    expect(NEXT_DOOR_FILTERS.map((f) => [f.label, f.value])).toEqual([
      ['All schools', null],
      ['10 miles', 10],
      ['25 miles', 25],
      ['50 miles', 50],
      ['100 miles', 100],
    ]);
    expect(radiusLabel(null)).toBe('All schools');
    expect(radiusLabel(25)).toBe('Within 25 miles');
  });

  it('uses a meaningful initial for the red avatar', () => {
    expect(universityInitial('Wilberforce University')).toBe('W');
    expect(universityInitial('The Ohio State University')).toBe('O');
  });

  it('only accepts https links', () => {
    expect(isHttpsUrl('https://www.wilberforce.edu/events')).toBe(true);
    expect(isHttpsUrl('http://wilberforce.edu')).toBe(false);
    expect(isHttpsUrl('wilberforce.edu')).toBe(false);
  });

  it('cleans tags', () => {
    expect(parseTags(' Music, tech ,music,, Free  food')).toEqual(['Music', 'tech', 'Free food']);
  });
});

describe('Next Door admin forms', () => {
  it('needs a name and real coordinates', () => {
    const errors = validateNearbyForm({
      name: 'W',
      city: '',
      state: '',
      latitude: '95',
      longitude: 'abc',
      websiteUrl: 'http://x.edu',
    });
    expect(Object.keys(errors).sort()).toEqual(['latitude', 'longitude', 'name', 'websiteUrl']);
    expect(
      validateNearbyForm({
        name: 'Wilberforce University',
        city: 'Wilberforce',
        state: 'OH',
        latitude: '39.7075',
        longitude: '-83.88056',
        websiteUrl: 'https://www.wilberforce.edu',
      }),
    ).toEqual({});
  });

  it('external listings need a future time, a place and a source link', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const base = {
      title: 'Homecoming Step Show',
      description: '',
      hostName: '',
      locationName: 'Gymnasium',
      locationAddress: '',
      tags: 'Music',
      sourceUrl: 'https://www.wilberforce.edu/events/step-show',
    };
    const start = new Date('2026-12-10T23:00:00Z');
    const end = new Date('2026-12-11T01:00:00Z');
    expect(validateExternalForm(base, start, end, now)).toEqual({});
    expect(
      validateExternalForm({ ...base, sourceUrl: '' }, start, end, now).sourceUrl,
    ).toBeTruthy();
    expect(validateExternalForm(base, new Date('2026-12-01T00:00:00Z'), end, now).when).toMatch(
      /future/,
    );
    expect(validateExternalForm(base, start, start, now).when).toMatch(/after the start/);
    expect(validateExternalForm({ ...base, tags: 'a,b,c,d,e,f' }, start, end, now).tags).toMatch(
      /up to 5/,
    );
  });
});
