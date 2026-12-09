/**
 * Map helpers for The Yard's meetup pins (no map SDK: a small slippy map on web-mercator tiles).
 * Everything here is pure except `searchPlaces`. The database re-checks every pin and every
 * check-in against the campus boundary (migration 3900); these helpers only explain it up front.
 */
import { distanceMeters } from '@/features/attendance/geo';

export const TILE_SIZE = 256;
export const MIN_ZOOM = 12;
export const MAX_ZOOM = 19;
export const DEFAULT_PIN_RADIUS_M = 75;
export const PIN_RADII = [50, 75, 100, 150] as const;

/**
 * OpenStreetMap's public tiles are fine for development and light use. For a production launch
 * point EXPO_PUBLIC_YARD_TILE_URL at a keyed tile provider ({z}/{x}/{y} placeholders).
 */
export const DEFAULT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export interface LatLng {
  latitude: number;
  longitude: number;
}

export function tileUrl(z: number, x: number, y: number, template?: string): string {
  const t = template ?? process.env.EXPO_PUBLIC_YARD_TILE_URL ?? DEFAULT_TILE_URL;
  return t.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Fractional tile coordinates of a point at a zoom level. */
export function toTile(p: LatLng, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const lat = Math.max(-85.05112878, Math.min(85.05112878, p.latitude));
  const x = ((p.longitude + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2) * n;
  return { x, y };
}

export function fromTile(x: number, y: number, z: number): LatLng {
  const n = 2 ** z;
  const longitude = (x / n) * 360 - 180;
  const latitude = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { latitude, longitude };
}

/** Metres covered by one screen pixel at a latitude and zoom. */
export function metersPerPixel(latitude: number, z: number): number {
  return (156543.03392 * Math.cos(rad(latitude))) / 2 ** z / (TILE_SIZE / 256);
}

export interface MapView {
  centre: LatLng;
  zoom: number;
  width: number;
  height: number;
}

/** Pixel position inside the map box for a point. */
export function project(view: MapView, p: LatLng): { x: number; y: number } {
  const c = toTile(view.centre, view.zoom);
  const t = toTile(p, view.zoom);
  return {
    x: view.width / 2 + (t.x - c.x) * TILE_SIZE,
    y: view.height / 2 + (t.y - c.y) * TILE_SIZE,
  };
}

/** The point under a pixel in the map box. */
export function unproject(view: MapView, x: number, y: number): LatLng {
  const c = toTile(view.centre, view.zoom);
  return fromTile(
    c.x + (x - view.width / 2) / TILE_SIZE,
    c.y + (y - view.height / 2) / TILE_SIZE,
    view.zoom,
  );
}

export interface PlacedTile {
  key: string;
  url: string;
  left: number;
  top: number;
}

/** The tiles that cover the map box. */
export function visibleTiles(view: MapView, template?: string): PlacedTile[] {
  const n = 2 ** view.zoom;
  const c = toTile(view.centre, view.zoom);
  const x0 = Math.floor(c.x - view.width / 2 / TILE_SIZE);
  const x1 = Math.floor(c.x + view.width / 2 / TILE_SIZE);
  const y0 = Math.floor(c.y - view.height / 2 / TILE_SIZE);
  const y1 = Math.floor(c.y + view.height / 2 / TILE_SIZE);
  const out: PlacedTile[] = [];
  for (let x = x0; x <= x1; x += 1) {
    for (let y = y0; y <= y1; y += 1) {
      if (y < 0 || y >= n) continue;
      const wrapped = ((x % n) + n) % n;
      out.push({
        key: `${view.zoom}/${x}/${y}`,
        url: tileUrl(view.zoom, wrapped, y, template),
        left: view.width / 2 + (x - c.x) * TILE_SIZE,
        top: view.height / 2 + (y - c.y) * TILE_SIZE,
      });
    }
  }
  return out;
}

/** A zoom level where the whole campus boundary fits the box with some margin. */
export function fitZoom(boundaryM: number, latitude: number, boxPx: number): number {
  for (let z = MAX_ZOOM; z >= MIN_ZOOM; z -= 1) {
    if ((2 * boundaryM) / metersPerPixel(latitude, z) <= boxPx * 0.9) return z;
  }
  return MIN_ZOOM;
}

/** Parses "39.717, -83.879" (also with spaces, semicolons or a tab). Null when it isn't a place. */
export function parseCoordinates(text: string): LatLng | null {
  const m = text.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (!(latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180)) return null;
  return { latitude, longitude };
}

export interface CampusCheck {
  ok: boolean;
  distanceM: number;
  boundaryM: number;
  message: string | null;
}

/** The same rule the database applies: a point must be within the boundary of the campus centre. */
export function campusCheck(centre: LatLng, boundaryM: number, point: LatLng): CampusCheck {
  const distanceM = Math.round(distanceMeters(centre, point));
  const ok = distanceM <= boundaryM;
  return {
    ok,
    distanceM,
    boundaryM,
    message: ok
      ? null
      : `That’s off campus. Meetups must be on campus: this pin is ${distanceM} m from the campus centre and the boundary is ${boundaryM} m.`,
  };
}

export interface PlaceResult {
  name: string;
  latitude: number;
  longitude: number;
}

/** Address / place search near the campus (OpenStreetMap Nominatim; light use only). */
export async function searchPlaces(
  query: string,
  centre: LatLng,
  boundaryM: number,
  fetcher: typeof fetch = fetch,
): Promise<PlaceResult[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const dLat = (boundaryM * 1.5) / 111_320;
  const dLon = dLat / Math.max(0.2, Math.cos(rad(centre.latitude)));
  const viewbox = [
    centre.longitude - dLon,
    centre.latitude + dLat,
    centre.longitude + dLon,
    centre.latitude - dLat,
  ].join(',');
  const url =
    'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&bounded=0' +
    `&viewbox=${viewbox}&q=${encodeURIComponent(q)}`;
  const res = await fetcher(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('Address search isn’t available right now.');
  const rows = (await res.json()) as unknown;
  if (!Array.isArray(rows)) return [];
  const out: PlaceResult[] = [];
  for (const r of rows) {
    const row = r as { lat?: string; lon?: string; display_name?: string; name?: string };
    const latitude = Number(row.lat);
    const longitude = Number(row.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    out.push({
      name: String(row.name || row.display_name || q).slice(0, 80),
      latitude,
      longitude,
    });
  }
  return out;
}
