/**
 * Event times are stored as instants (timestamptz) and always shown and entered
 * in the university's time zone, so a phone set to another zone still sees
 * campus time.
 */
export interface WallTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
}

function partsFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

/** Wall-clock time at `timeZone` for an instant. */
export function wallTimeIn(at: Date, timeZone: string): WallTime {
  const parts = Object.fromEntries(
    partsFormatter(timeZone)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

function offsetMs(at: number, timeZone: string): number {
  const w = wallTimeIn(new Date(at), timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - Math.floor(at / 60000) * 60000;
}

/** The instant when the clock at `timeZone` reads `wall`. */
export function instantAt(wall: WallTime, timeZone: string): Date {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const first = guess - offsetMs(guess, timeZone);
  // Second pass settles daylight-saving transitions.
  return new Date(guess - offsetMs(first, timeZone));
}

/** Pickers work in device-local time; these convert to and from campus wall time. */
export function toPickerDate(at: Date, timeZone: string): Date {
  const w = wallTimeIn(at, timeZone);
  return new Date(w.year, w.month - 1, w.day, w.hour, w.minute);
}

export function fromPickerDate(picked: Date, timeZone: string): Date {
  return instantAt(
    {
      year: picked.getFullYear(),
      month: picked.getMonth() + 1,
      day: picked.getDate(),
      hour: picked.getHours(),
      minute: picked.getMinutes(),
    },
    timeZone,
  );
}

const dayFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' });
const timeFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });

export function formatEventDay(at: Date, timeZone: string): string {
  return dayFormat(timeZone).format(at);
}

export function formatEventTime(at: Date, timeZone: string): string {
  return timeFormat(timeZone).format(at);
}

/** "Wed, Dec 9 · 7:00 PM – 9:00 PM", or both days when it spans midnight. */
export function formatEventWhen(startsAt: string, endsAt: string, timeZone: string): string {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  const sameDay = formatEventDay(s, timeZone) === formatEventDay(e, timeZone);
  return sameDay
    ? `${formatEventDay(s, timeZone)} · ${formatEventTime(s, timeZone)} – ${formatEventTime(e, timeZone)}`
    : `${formatEventDay(s, timeZone)}, ${formatEventTime(s, timeZone)} – ${formatEventDay(e, timeZone)}, ${formatEventTime(e, timeZone)}`;
}

/** Short zone name for labels, e.g. "EST". */
export function zoneAbbreviation(timeZone: string, at: Date = new Date()): string {
  return (
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? timeZone
  );
}

export type DateWindow = 'upcoming' | 'today' | 'week' | 'weekend';

export const DATE_WINDOWS: readonly { value: DateWindow; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Next 7 days' },
  { value: 'weekend', label: 'This weekend' },
];

function addDays(w: WallTime, days: number): WallTime {
  const d = new Date(Date.UTC(w.year, w.month - 1, w.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: 0,
    minute: 0,
  };
}

/** Time range for a date filter, in campus time. `after`/`before` are ISO strings. */
export function dateWindowRange(
  window: DateWindow,
  timeZone: string,
  now: Date = new Date(),
): { after?: string; before?: string } {
  if (window === 'upcoming') return {};
  const today = wallTimeIn(now, timeZone);
  if (window === 'today') {
    return {
      after: now.toISOString(),
      before: instantAt(addDays(today, 1), timeZone).toISOString(),
    };
  }
  if (window === 'week') {
    return {
      after: now.toISOString(),
      before: new Date(now.getTime() + 7 * 86400000).toISOString(),
    };
  }
  // Weekend: Friday 5 PM through Sunday night.
  const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
  const daysToMonday = weekday === 0 ? 1 : 8 - weekday;
  const end = instantAt(addDays(today, daysToMonday), timeZone);
  const inWeekend = weekday === 6 || weekday === 0;
  const friday = { ...addDays(today, (5 - weekday + 7) % 7), hour: 17 };
  const start = inWeekend
    ? now
    : new Date(Math.max(instantAt(friday, timeZone).getTime(), now.getTime()));
  return { after: start.toISOString(), before: end.toISOString() };
}
