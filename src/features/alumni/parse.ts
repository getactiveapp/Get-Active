import type { AccountType } from '@/types/database';

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
}
function num(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}
function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export interface AlumniHubEvent {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  locationName: string;
  hostName: string;
  imagePath: string | null;
  goingCount: number;
  reunionClassYear: number | null;
  myClass: boolean;
}

export interface AlumniMembershipSummary {
  source: string;
  startsAt: string;
  endsAt: string | null;
}

export interface AlumniHub {
  accountType: AccountType | null;
  graduationYear: number | null;
  inNetwork: boolean;
  hasAlumniProfile: boolean;
  networkCount: number;
  classmatesInNetwork: number;
  membership: AlumniMembershipSummary | null;
  upcomingEvents: AlumniHubEvent[];
}

export function parseAlumniHub(raw: unknown): AlumniHub {
  const o = obj(raw);
  const m = o.membership ? obj(o.membership) : null;
  return {
    accountType: (str(o.account_type) as AccountType | null) ?? null,
    graduationYear: o.graduation_year == null ? null : num(o.graduation_year),
    inNetwork: o.in_network === true,
    hasAlumniProfile: o.has_alumni_profile === true,
    networkCount: num(o.network_count),
    classmatesInNetwork: num(o.classmates_in_network),
    membership:
      m && str(m.source)
        ? { source: str(m.source) ?? '', startsAt: str(m.starts_at) ?? '', endsAt: str(m.ends_at) }
        : null,
    upcomingEvents: arr(o.upcoming_events)
      .map(obj)
      .filter((e) => typeof e.id === 'string' && typeof e.title === 'string')
      .map((e) => ({
        id: String(e.id),
        title: String(e.title),
        startsAt: str(e.starts_at) ?? '',
        endsAt: str(e.ends_at) ?? '',
        locationName: str(e.location_name) ?? '',
        hostName: str(e.host_name) ?? '',
        imagePath: str(e.image_path),
        goingCount: num(e.going_count),
        reunionClassYear: e.reunion_class_year == null ? null : num(e.reunion_class_year),
        myClass: e.my_class === true,
      })),
  };
}

export type AlumniAnalyticsPeriod = 7 | 30 | 90 | 365;

export interface AlumniAnalytics {
  days: number;
  alumni: number;
  activeAlum: number;
  awaitingVerification: number;
  membershipsComplimentary: number;
  membershipsPaid: number;
  inNetwork: number;
  activeInPeriod: number;
  alumniEvents: number;
  eventsByActiveAlum: number;
  postsByActiveAlum: number;
  alumniRegistrations: number;
  alumniCheckIns: number;
  byDecade: { decade: number; members: number }[];
  smallGroups: number;
  topEvents: { id: string; title: string; startsAt: string; going: number; checkIns: number }[];
}

export function parseAlumniAnalytics(raw: unknown): AlumniAnalytics {
  const o = obj(raw);
  return {
    days: num(o.days),
    alumni: num(o.alumni),
    activeAlum: num(o.active_alum),
    awaitingVerification: num(o.awaiting_verification),
    membershipsComplimentary: num(o.memberships_complimentary),
    membershipsPaid: num(o.memberships_paid),
    inNetwork: num(o.in_network),
    activeInPeriod: num(o.active_in_period),
    alumniEvents: num(o.alumni_events),
    eventsByActiveAlum: num(o.events_by_active_alum),
    postsByActiveAlum: num(o.posts_by_active_alum),
    alumniRegistrations: num(o.alumni_registrations),
    alumniCheckIns: num(o.alumni_check_ins),
    byDecade: arr(o.by_decade)
      .map(obj)
      .map((d) => ({ decade: num(d.decade), members: num(d.members) })),
    smallGroups: num(o.by_decade_small_groups),
    topEvents: arr(o.top_alumni_events)
      .map(obj)
      .filter((e) => typeof e.id === 'string')
      .map((e) => ({
        id: String(e.id),
        title: str(e.title) ?? '',
        startsAt: str(e.starts_at) ?? '',
        going: num(e.going),
        checkIns: num(e.check_ins),
      })),
  };
}
