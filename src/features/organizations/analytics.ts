import type { Json } from '@/types/database';

export interface EventStatRow {
  id: string;
  title: string;
  startsAt: string;
  status: string;
  ended: boolean;
  capacity: number | null;
  registrations: number;
  checkIns: number;
  pendingCheckIns: number;
}

export interface HypeManTip {
  topic: string;
  tip: string;
}

export interface CreatorAnalytics {
  eventsPublished: number;
  eventsUpcoming: number;
  eventsPast: number;
  eventsCancelled: number;
  registrations: number;
  checkIns: number;
  pendingCheckIns: number;
  pastRegistrations: number;
  pastCheckIns: number;
  posts: number;
  posts30d: number;
  /** HYPE MAN tips computed by the database from these numbers (rule-based). */
  hypeManTips: HypeManTip[];
  events: EventStatRow[];
}

function obj(value: Json | undefined): Record<string, Json | undefined> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function num(value: Json | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
function optNum(value: Json | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function str(value: Json | undefined): string {
  return typeof value === 'string' ? value : '';
}

/** Parses the jsonb returned by organization_analytics() / my_event_analytics(). */
export function parseAnalytics(raw: Json): CreatorAnalytics {
  const a = obj(raw);
  const events = Array.isArray(a.events) ? a.events : [];
  return {
    eventsPublished: num(a.events_published),
    eventsUpcoming: num(a.events_upcoming),
    eventsPast: num(a.events_past),
    eventsCancelled: num(a.events_cancelled),
    registrations: num(a.registrations),
    checkIns: num(a.check_ins),
    pendingCheckIns: num(a.pending_check_ins),
    pastRegistrations: num(a.past_registrations),
    pastCheckIns: num(a.past_check_ins),
    posts: num(a.posts),
    posts30d: num(a.posts_30d),
    hypeManTips: (Array.isArray(a.hype_man_tips) ? a.hype_man_tips : []).flatMap((t) => {
      const r = obj(t);
      const tip = str(r.tip);
      return tip ? [{ topic: str(r.topic), tip }] : [];
    }),
    events: events.map((e) => {
      const r = obj(e);
      return {
        id: str(r.id),
        title: str(r.title),
        startsAt: str(r.starts_at),
        status: str(r.status),
        ended: r.ended === true,
        capacity: optNum(r.capacity),
        registrations: num(r.registrations),
        checkIns: num(r.check_ins),
        pendingCheckIns: num(r.pending_check_ins),
      };
    }),
  };
}

/** Verified check-ins ÷ registrations, as a whole percent; null when nothing to compare. */
export function showUpRate(registrations: number, checkIns: number): number | null {
  if (registrations <= 0) return null;
  return Math.round((Math.min(checkIns, registrations) / registrations) * 100);
}

export function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${rate}%`;
}
