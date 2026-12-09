import { describe, expect, it, jest } from '@jest/globals';

import {
  campusCheck,
  fitZoom,
  fromTile,
  metersPerPixel,
  parseCoordinates,
  project,
  searchPlaces,
  tileUrl,
  toTile,
  unproject,
  visibleTiles,
  type MapView,
} from '../map';

const CAMPUS = { latitude: 39.716727, longitude: -83.879095 };

describe('tiles and projection', () => {
  it('round-trips a point through tile coordinates', () => {
    const t = toTile(CAMPUS, 17);
    const p = fromTile(t.x, t.y, 17);
    expect(p.latitude).toBeCloseTo(CAMPUS.latitude, 6);
    expect(p.longitude).toBeCloseTo(CAMPUS.longitude, 6);
  });
  it('puts the map centre in the middle of the box and unprojects taps', () => {
    const view: MapView = { centre: CAMPUS, zoom: 17, width: 320, height: 240 };
    const mid = project(view, CAMPUS);
    expect(mid.x).toBeCloseTo(160, 5);
    expect(mid.y).toBeCloseTo(120, 5);
    const right = unproject(view, 220, 120);
    expect(right.longitude).toBeGreaterThan(CAMPUS.longitude);
    const back = project(view, right);
    expect(back.x).toBeCloseTo(220, 4);
  });
  it('covers the box with tiles and builds URLs', () => {
    const view: MapView = { centre: CAMPUS, zoom: 16, width: 320, height: 240 };
    const tiles = visibleTiles(view, 'https://t.example/{z}/{x}/{y}.png');
    expect(tiles.length).toBeGreaterThanOrEqual(4);
    expect(tiles.every((t) => t.url.startsWith('https://t.example/16/'))).toBe(true);
    expect(Math.min(...tiles.map((t) => t.left))).toBeLessThanOrEqual(0);
    expect(tileUrl(3, 4, 5, 'x/{z}/{x}/{y}')).toBe('x/3/4/5');
  });
  it('fits the campus boundary in the map box', () => {
    const z = fitZoom(2000, CAMPUS.latitude, 300);
    expect((2 * 2000) / metersPerPixel(CAMPUS.latitude, z)).toBeLessThanOrEqual(300 * 0.9);
    expect(fitZoom(100000, CAMPUS.latitude, 300)).toBe(12);
  });
});

describe('parseCoordinates', () => {
  it('reads latitude and longitude', () => {
    expect(parseCoordinates('39.7170, -83.8790')).toEqual({ latitude: 39.717, longitude: -83.879 });
    expect(parseCoordinates(' 39.7 -83.8 ')).toEqual({ latitude: 39.7, longitude: -83.8 });
  });
  it('refuses nonsense and impossible places', () => {
    expect(parseCoordinates('library')).toBeNull();
    expect(parseCoordinates('91, 10')).toBeNull();
    expect(parseCoordinates('10, 181')).toBeNull();
    expect(parseCoordinates('')).toBeNull();
  });
});

describe('campusCheck', () => {
  it('accepts pins inside the boundary', () => {
    const r = campusCheck(CAMPUS, 2000, { latitude: 39.7185, longitude: -83.879 });
    expect(r.ok).toBe(true);
    expect(r.message).toBeNull();
  });
  it('rejects pins off campus with the distance and the boundary', () => {
    const r = campusCheck(CAMPUS, 2000, { latitude: 39.6848, longitude: -83.9297 });
    expect(r.ok).toBe(false);
    expect(r.message).toContain('off campus');
    expect(r.message).toContain('2000 m');
    expect(r.distanceM).toBeGreaterThan(4000);
  });
  it('uses the campus boundary, not a fixed 1.5 km', () => {
    const p = { latitude: 39.7167 + 0.0165, longitude: -83.879095 }; // about 1.8 km north
    expect(campusCheck(CAMPUS, 1500, p).ok).toBe(false);
    expect(campusCheck(CAMPUS, 3000, p).ok).toBe(true);
  });
});

describe('searchPlaces', () => {
  it('skips short queries and parses results', async () => {
    const fetcher = jest.fn(async () => ({
      ok: true,
      json: async () => [
        { lat: '39.7174', lon: '-83.8771', display_name: 'Library, Wilberforce', name: 'Library' },
        { lat: 'x', lon: '1' },
      ],
    })) as unknown as typeof fetch;
    expect(await searchPlaces('ab', CAMPUS, 2000, fetcher)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    const out = await searchPlaces('Library', CAMPUS, 2000, fetcher);
    expect(out).toEqual([{ name: 'Library', latitude: 39.7174, longitude: -83.8771 }]);
  });
  it('reports a failed search', async () => {
    const fetcher = (async () => ({ ok: false })) as unknown as typeof fetch;
    await expect(searchPlaces('Library', CAMPUS, 2000, fetcher)).rejects.toThrow(/isn’t available/);
  });
});
