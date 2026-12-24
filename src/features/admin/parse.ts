import type { AccountType, Json, VerificationStatus } from '@/types/database';

function obj(value: Json | undefined): Record<string, Json | undefined> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function arr(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : [];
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
function optStr(value: Json | undefined): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

// ---------------------------------------------------------------------------
// Dashboard overview (dashboard_overview())
// ---------------------------------------------------------------------------

export const QUEUE_KEYS = [
  'pending_accounts',
  'active_member_applications',
  'content_reports',
  'yard_review',
  'manual_check_ins',
  'organization_contacts',
  'yard_restrictions',
  'member_suspensions',
] as const;
export type QueueKey = (typeof QUEUE_KEYS)[number];

export interface DashboardOverview {
  isUniversityAdmin: boolean;
  isOwner: boolean;
  universityAnalytics: boolean;
  myEvents: {
    upcoming: number;
    drafts: number;
    goingUpcoming: number;
    checkIns30d: number;
  } | null;
  /** null = the caller doesn't hold that queue's permission (the server decided). */
  queues: Record<QueueKey, number | null>;
}

export function parseOverview(raw: Json): DashboardOverview {
  const o = obj(raw);
  const q = obj(o.queues);
  const my = o.my_events && typeof o.my_events === 'object' ? obj(o.my_events) : null;
  const queues = Object.fromEntries(QUEUE_KEYS.map((k) => [k, optNum(q[k])])) as Record<
    QueueKey,
    number | null
  >;
  return {
    isUniversityAdmin: o.is_university_admin === true,
    isOwner: o.is_owner === true,
    universityAnalytics: o.university_analytics === true,
    myEvents: my
      ? {
          upcoming: num(my.upcoming),
          drafts: num(my.drafts),
          goingUpcoming: num(my.going_upcoming),
          checkIns30d: num(my.check_ins_30d),
        }
      : null,
    queues,
  };
}

/** Ongoing states, not to-dos: they're listed but not counted as waiting. */
const ONGOING: readonly QueueKey[] = ['yard_restrictions', 'member_suspensions'];

/** Items waiting for a decision (Yard restrictions and paused accounts are ongoing). */
export function openQueueTotal(queues: Record<QueueKey, number | null>): number {
  return QUEUE_KEYS.filter((k) => !ONGOING.includes(k)).reduce(
    (sum, k) => sum + (queues[k] ?? 0),
    0,
  );
}

// ---------------------------------------------------------------------------
// University analytics (university_analytics(p_days))
// ---------------------------------------------------------------------------

export const ANALYTICS_PERIODS = [7, 30, 90, 365] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

export interface TrendPoint {
  from: string;
  to: string;
  activeUsers: number;
  registrations: number;
  checkIns: number;
  posts: number;
  yardListings: number;
}

export interface PopularEvent {
  id: string;
  title: string;
  startsAt: string;
  ended: boolean;
  hostName: string;
  registrations: number;
  checkIns: number;
  likes: number;
}

export interface OrganizationEngagement {
  id: string;
  name: string;
  category: string;
  events: number;
  registrations: number;
  checkIns: number;
  posts: number;
}

export interface UniversityAnalytics {
  periodDays: number;
  from: string;
  to: string;
  timeZone: string;
  members: {
    total: number;
    byType: Partial<Record<AccountType, number>>;
    universityAdmins: number;
    newInPeriod: number;
    pendingVerification: number;
  };
  activeUsers: { today: number; last7: number; last30: number; inPeriod: number };
  events: {
    heldInPeriod: number;
    upcoming: number;
    cancelledInPeriod: number;
    registrations: number;
    checkIns: number;
    pendingCheckIns: number;
    likes: number;
    endedRegistrations: number;
    endedCheckIns: number;
  };
  participation: { students: number; registered: number; checkedIn: number };
  popularEvents: PopularEvent[];
  organizations: { active: number; top: OrganizationEngagement[] };
  posts: { created: number; posters: number; likes: number; shares: number };
  campusActivity: {
    eventsCreated: number;
    yardListingsPublished: number;
    yardExchangesCompleted: number;
    hypeManQuestions: number;
  };
  trends: { bucket: 'week' | 'month'; points: TrendPoint[] };
}

export function parseUniversityAnalytics(raw: Json): UniversityAnalytics {
  const a = obj(raw);
  const m = obj(a.members);
  const au = obj(a.active_users);
  const ev = obj(a.events);
  const pa = obj(a.participation);
  const org = obj(a.organizations);
  const po = obj(a.posts);
  const ca = obj(a.campus_activity);
  const tr = obj(a.trends);
  const byType: Partial<Record<AccountType, number>> = {};
  for (const [k, v] of Object.entries(obj(m.by_type))) byType[k as AccountType] = num(v);
  return {
    periodDays: num(a.period_days),
    from: str(a.from),
    to: str(a.to),
    timeZone: str(a.time_zone),
    members: {
      total: num(m.total),
      byType,
      universityAdmins: num(m.university_admins),
      newInPeriod: num(m.new_in_period),
      pendingVerification: num(m.pending_verification),
    },
    activeUsers: {
      today: num(au.today),
      last7: num(au.last_7_days),
      last30: num(au.last_30_days),
      inPeriod: num(au.in_period),
    },
    events: {
      heldInPeriod: num(ev.held_in_period),
      upcoming: num(ev.upcoming),
      cancelledInPeriod: num(ev.cancelled_in_period),
      registrations: num(ev.registrations_in_period),
      checkIns: num(ev.check_ins_in_period),
      pendingCheckIns: num(ev.pending_check_ins),
      likes: num(ev.likes_in_period),
      endedRegistrations: num(ev.ended_registrations),
      endedCheckIns: num(ev.ended_check_ins),
    },
    participation: {
      students: num(pa.students),
      registered: num(pa.registered),
      checkedIn: num(pa.checked_in),
    },
    popularEvents: arr(a.popular_events).map((e) => {
      const r = obj(e);
      return {
        id: str(r.id),
        title: str(r.title),
        startsAt: str(r.starts_at),
        ended: r.ended === true,
        hostName: str(r.host_name),
        registrations: num(r.registrations),
        checkIns: num(r.check_ins),
        likes: num(r.likes),
      };
    }),
    organizations: {
      active: num(org.active),
      top: arr(org.top).map((o) => {
        const r = obj(o);
        return {
          id: str(r.id),
          name: str(r.name),
          category: str(r.category),
          events: num(r.events),
          registrations: num(r.registrations),
          checkIns: num(r.check_ins),
          posts: num(r.posts),
        };
      }),
    },
    posts: {
      created: num(po.created_in_period),
      posters: num(po.posters_in_period),
      likes: num(po.likes_in_period),
      shares: num(po.shares_in_period),
    },
    campusActivity: {
      eventsCreated: num(ca.events_created),
      yardListingsPublished: num(ca.yard_listings_published),
      yardExchangesCompleted: num(ca.yard_exchanges_completed),
      hypeManQuestions: num(ca.hype_man_questions),
    },
    trends: {
      bucket: tr.bucket === 'month' ? 'month' : 'week',
      points: arr(tr.points).map((p) => {
        const r = obj(p);
        return {
          from: str(r.from),
          to: str(r.to),
          activeUsers: num(r.active_users),
          registrations: num(r.registrations),
          checkIns: num(r.check_ins),
          posts: num(r.posts),
          yardListings: num(r.yard_listings),
        };
      }),
    },
  };
}

/** Whole-number percentage, or null when there's nothing to divide by. */
export function percent(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 100);
}

export function formatPercent(value: number | null): string {
  return value === null ? '–' : `${value}%`;
}

// ---------------------------------------------------------------------------
// Member details (admin_member())
// ---------------------------------------------------------------------------

export interface MemberGrant {
  id: string;
  permission: string;
  grantedAt: string;
  expiresAt: string | null;
  grantedBy: string | null;
}

export interface MemberAuditEntry {
  id: number;
  action: string;
  createdAt: string;
  actorName: string | null;
  reason: string | null;
}

export interface MemberDetails {
  id: string;
  displayName: string;
  username: string | null;
  email: string;
  emailConfirmed: boolean;
  avatarPath: string | null;
  accountType: AccountType;
  verificationStatus: VerificationStatus;
  verificationNote: string | null;
  jobTitle: string | null;
  graduationYear: number | null;
  createdAt: string;
  isSelf: boolean;
  viewerIsOwner: boolean;
  owner: { grantedAt: string; grantedBy: string | null } | null;
  ownerCount: number;
  admin: { grantedAt: string; grantedBy: string | null } | null;
  adminCount: number;
  grants: MemberGrant[];
  rolePermissions: string[];
  yardRestriction: { reason: string; endsAt: string | null; automatic: boolean } | null;
  organizations: { id: string; name: string; role: string; status: string }[];
  counts: { eventsCreated: number; posts: number; checkIns: number; yardListings: number };
  /** null when the viewer can't read the audit log. */
  audit: MemberAuditEntry[] | null;
}

export function parseMember(raw: Json): MemberDetails {
  const m = obj(raw);
  const owner = m.owner && typeof m.owner === 'object' ? obj(m.owner) : null;
  const admin = m.admin && typeof m.admin === 'object' ? obj(m.admin) : null;
  const yr =
    m.yard_restriction && typeof m.yard_restriction === 'object' ? obj(m.yard_restriction) : null;
  const c = obj(m.counts);
  return {
    id: str(m.id),
    displayName: str(m.display_name),
    username: optStr(m.username),
    email: str(m.email),
    emailConfirmed: m.email_confirmed === true,
    avatarPath: optStr(m.avatar_path),
    accountType: str(m.account_type) as AccountType,
    verificationStatus: str(m.verification_status) as VerificationStatus,
    verificationNote: optStr(m.verification_note),
    jobTitle: optStr(m.job_title),
    graduationYear: optNum(m.graduation_year),
    createdAt: str(m.created_at),
    isSelf: m.is_self === true,
    viewerIsOwner: m.viewer_is_owner === true,
    owner: owner ? { grantedAt: str(owner.granted_at), grantedBy: optStr(owner.granted_by) } : null,
    ownerCount: num(m.owner_count),
    admin: admin ? { grantedAt: str(admin.granted_at), grantedBy: optStr(admin.granted_by) } : null,
    adminCount: num(m.admin_count),
    grants: arr(m.grants).map((g) => {
      const r = obj(g);
      return {
        id: str(r.id),
        permission: str(r.permission),
        grantedAt: str(r.granted_at),
        expiresAt: optStr(r.expires_at),
        grantedBy: optStr(r.granted_by),
      };
    }),
    rolePermissions: arr(m.role_permissions).map((p) => str(p)),
    yardRestriction: yr
      ? { reason: str(yr.reason), endsAt: optStr(yr.ends_at), automatic: yr.automatic === true }
      : null,
    organizations: arr(m.organizations).map((o) => {
      const r = obj(o);
      return { id: str(r.id), name: str(r.name), role: str(r.role), status: str(r.status) };
    }),
    counts: {
      eventsCreated: num(c.events_created),
      posts: num(c.posts),
      checkIns: num(c.check_ins),
      yardListings: num(c.yard_listings),
    },
    audit: Array.isArray(m.audit)
      ? m.audit.map((a) => {
          const r = obj(a);
          return {
            id: num(r.id),
            action: str(r.action),
            createdAt: str(r.created_at),
            actorName: optStr(r.actor_name),
            reason: optStr(r.reason),
          };
        })
      : null,
  };
}
