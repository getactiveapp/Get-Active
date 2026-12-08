/** Mirrors the nearby_universities / external_events checks (migration 3200). */
export const NEARBY_NAME_MAX = 120;
export const EXTERNAL_TITLE_MAX = 120;
export const EXTERNAL_DESCRIPTION_MAX = 2000;
export const EXTERNAL_TAGS_MAX = 5;
export const EXTERNAL_TAG_MAX_LENGTH = 30;

/** Next Door filter: every school, or only schools within a number of miles (null = all). */
export type NextDoorRadius = number | null;
export const NEXT_DOOR_RADII = [10, 25, 50, 100] as const;
export const NEXT_DOOR_FILTERS: { value: NextDoorRadius; label: string }[] = [
  { value: null, label: 'All schools' },
  ...NEXT_DOOR_RADII.map((m) => ({ value: m as NextDoorRadius, label: `${m} miles` })),
];

export function radiusLabel(radius: NextDoorRadius): string {
  return radius === null ? 'All schools' : `Within ${radius} miles`;
}

/** "0.6 miles away", "1 mile away". */
export function distanceLabel(miles: number | null | undefined): string | null {
  if (miles === null || miles === undefined || Number.isNaN(Number(miles))) return null;
  const m = Math.round(Number(miles) * 10) / 10;
  return `${m} ${m === 1 ? 'mile' : 'miles'} away`;
}

export function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "0.6 miles away · 12 events" (distance left off when a campus has no coordinates yet). */
export function nearbySummary(miles: number | null | undefined, events: number): string {
  return [distanceLabel(miles), countLabel(events, 'event', 'events')].filter(Boolean).join(' · ');
}

/** First letter of the school's name for the red avatar ("The Ohio State…" → "O"). */
export function universityInitial(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const word = words.find((w) => !/^(the|of|at)$/i.test(w)) ?? words[0] ?? '?';
  return (word[0] ?? '?').toUpperCase();
}

export function isHttpsUrl(value: string): boolean {
  const v = value.trim();
  if (!/^https:\/\/[^\s/$.?#][^\s]*$/i.test(v)) return false;
  try {
    return new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Splits "music, Tech  ,music" into ["music", "Tech"]: trimmed, deduped (case-insensitive). */
export function parseTags(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(',')) {
    const t = raw.trim().replace(/\s+/g, ' ');
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

export interface NearbyForm {
  name: string;
  city: string;
  state: string;
  latitude: string;
  longitude: string;
  websiteUrl: string;
}

export type NearbyFormErrors = Partial<Record<keyof NearbyForm, string>>;

export function validateNearbyForm(f: NearbyForm): NearbyFormErrors {
  const e: NearbyFormErrors = {};
  const name = f.name.trim();
  if (name.length < 2 || name.length > NEARBY_NAME_MAX) e.name = 'Use 2-120 characters.';
  const lat = Number(f.latitude.trim());
  const lon = Number(f.longitude.trim());
  if (!f.latitude.trim() || Number.isNaN(lat) || lat < -90 || lat > 90)
    e.latitude = 'Enter a latitude between -90 and 90.';
  if (!f.longitude.trim() || Number.isNaN(lon) || lon < -180 || lon > 180)
    e.longitude = 'Enter a longitude between -180 and 180.';
  if (f.websiteUrl.trim() && !isHttpsUrl(f.websiteUrl)) e.websiteUrl = 'Use an https:// link.';
  return e;
}

export interface ExternalForm {
  title: string;
  description: string;
  hostName: string;
  locationName: string;
  locationAddress: string;
  tags: string;
  sourceUrl: string;
}

export type ExternalFormErrors = Partial<Record<keyof ExternalForm | 'when', string>>;

export function validateExternalForm(
  f: ExternalForm,
  startsAt: Date,
  endsAt: Date,
  now = new Date(),
): ExternalFormErrors {
  const e: ExternalFormErrors = {};
  const title = f.title.trim();
  if (title.length < 3 || title.length > EXTERNAL_TITLE_MAX) e.title = 'Use 3-120 characters.';
  if (f.description.trim().length > EXTERNAL_DESCRIPTION_MAX)
    e.description = 'Keep the description under 2000 characters.';
  const place = f.locationName.trim();
  if (place.length < 2 || place.length > 120) e.locationName = 'Where is it? (2-120 characters)';
  const tags = parseTags(f.tags);
  if (tags.length > EXTERNAL_TAGS_MAX) e.tags = `Use up to ${EXTERNAL_TAGS_MAX} tags.`;
  else if (tags.some((t) => t.length > EXTERNAL_TAG_MAX_LENGTH))
    e.tags = `Keep each tag under ${EXTERNAL_TAG_MAX_LENGTH} characters.`;
  if (!isHttpsUrl(f.sourceUrl)) e.sourceUrl = 'Link to the school’s event page (https://).';
  if (startsAt.getTime() <= now.getTime()) e.when = 'Pick a start time in the future.';
  else if (endsAt.getTime() <= startsAt.getTime()) e.when = 'The end must be after the start.';
  return e;
}
