import type { AccountType, AppRole } from '@/types/database';

/**
 * Typed mirror of the backend permission catalog
 * (supabase/migrations/20261207000200_profiles_roles_permissions.sql).
 *
 * IMPORTANT: this file only shapes the UI (which buttons and tabs to show). It is
 * never the security boundary. The database enforces every permission through RLS
 * and SECURITY DEFINER functions, and the app must always handle a server refusal
 * gracefully even if the UI thought the action was allowed (spec §16, §47).
 *
 * The real permission set for a signed-in user comes from the `my_permissions()`
 * RPC (see usePermissions). ROLE_PERMISSIONS below documents the defaults and is
 * kept in sync with the SQL by __tests__/permissions.test.ts.
 */

export const PERMISSIONS = [
  'events.view',
  'events.register',
  'events.create',
  'events.manage_own',
  'events.manage_any',
  'attendance.check_in',
  'attendance.view_own',
  'attendance.view_own_events',
  'attendance.view_university',
  'posts.view',
  'posts.interact',
  'posts.create',
  'posts.moderate',
  'reports.create',
  'community.friend_finder',
  'community.next_door',
  'hypeman.use',
  'yard.view',
  'yard.list',
  'yard.moderate',
  'organizations.manage_own',
  'analytics.view_own_events',
  'analytics.view_university',
  'insights.view_ai_feedback',
  'applications.review_active_member',
  'users.manage',
  'roles.manage',
  'university.manage_settings',
  'moderation.manage',
  'audit_log.view',
  'announcements.send',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ACCOUNT_TYPES: readonly AccountType[] = [
  'student',
  'faculty',
  'staff',
  'active_member',
  'alumni',
  'active_alum',
];

export const ACCOUNT_TYPE_LABELS: Record<AppRole, string> = {
  student: 'Student',
  faculty: 'Faculty',
  staff: 'Staff',
  active_member: 'Active Member',
  alumni: 'Alumni',
  active_alum: 'Active Alum',
  university_admin: 'University Admin',
  owner: 'Owner',
};

const BASE: readonly Permission[] = [
  'events.view',
  'events.register',
  'attendance.check_in',
  'attendance.view_own',
  'posts.view',
  'posts.interact',
  'reports.create',
  'community.friend_finder',
  'community.next_door',
  'hypeman.use',
  'yard.view',
  'yard.list',
];

// Friend Finder is for Students and Active Members only (migration 3400).
const NO_FRIEND_FINDER = (list: readonly Permission[]) =>
  list.filter((p) => p !== 'community.friend_finder');

const ALUMNI_BASE: readonly Permission[] = [
  'events.view',
  'events.register',
  'posts.view',
  'posts.interact',
  'reports.create',
  'community.next_door',
  'hypeman.use',
  'yard.view',
  'yard.list',
];

const CREATOR: readonly Permission[] = [
  'events.create',
  'events.manage_own',
  'attendance.view_own_events',
  'analytics.view_own_events',
  'insights.view_ai_feedback',
  'posts.create',
];

/** Default permissions per role (verified accounts only). Mirrors role_permissions. */
export const ROLE_PERMISSIONS: Record<AppRole, readonly Permission[]> = {
  student: BASE,
  faculty: [...NO_FRIEND_FINDER(BASE), ...CREATOR, 'analytics.view_university'],
  staff: [...NO_FRIEND_FINDER(BASE), ...CREATOR],
  active_member: [...BASE, ...CREATOR, 'organizations.manage_own'],
  alumni: ALUMNI_BASE,
  active_alum: [...ALUMNI_BASE, ...CREATOR],
  university_admin: PERMISSIONS,
  owner: PERMISSIONS,
};

/** Account types that can use Friend Finder; the database refuses everyone else, even admins. */
export const FRIEND_FINDER_ACCOUNT_TYPES: readonly string[] = ['student', 'active_member'];

/** Show Friend Finder to Students, Active Members, and Owners who hold the permission. */
export function canUseFriendFinder(
  accountType: string | null | undefined,
  hasPermission: boolean,
  isOwner = false,
): boolean {
  return (
    hasPermission &&
    (isOwner || (!!accountType && FRIEND_FINDER_ACCOUNT_TYPES.includes(accountType)))
  );
}

/** Permissions an admin may grant to an individual (permissions.grantable in SQL). */
export const GRANTABLE_PERMISSIONS: readonly Permission[] = [
  'events.manage_any',
  'attendance.view_university',
  'posts.moderate',
  'yard.moderate',
  'analytics.view_university',
  'applications.review_active_member',
  'moderation.manage',
  'announcements.send',
];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** An immutable set of permissions resolved from the backend. */
export class PermissionSet {
  private readonly set: ReadonlySet<Permission>;

  constructor(permissions: Iterable<string>) {
    const valid = new Set<Permission>();
    for (const p of permissions) {
      // Unknown keys (e.g. added server-side before an app update) are ignored safely.
      if (isPermission(p)) valid.add(p);
    }
    this.set = valid;
  }

  static empty(): PermissionSet {
    return new PermissionSet([]);
  }

  has(permission: Permission): boolean {
    return this.set.has(permission);
  }

  hasAll(...permissions: Permission[]): boolean {
    return permissions.every((p) => this.set.has(p));
  }

  hasAny(...permissions: Permission[]): boolean {
    return permissions.some((p) => this.set.has(p));
  }

  get size(): number {
    return this.set.size;
  }

  toArray(): Permission[] {
    return [...this.set];
  }
}
