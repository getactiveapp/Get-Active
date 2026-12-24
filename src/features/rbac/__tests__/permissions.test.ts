/// <reference types="node" />
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  GRANTABLE_PERMISSIONS,
  PERMISSIONS,
  PermissionSet,
  ROLE_PERMISSIONS,
  canUseFriendFinder,
  isPermission,
} from '../permissions';

const audiences = readFileSync(
  join(
    __dirname,
    '../../../../supabase/migrations/20261207003400_next_door_filter_and_audiences.sql',
  ),
  'utf8',
);

const migration = readFileSync(
  join(__dirname, '../../../../supabase/migrations/20261207000200_profiles_roles_permissions.sql'),
  'utf8',
);

// Permissions added by later migrations, in order.
const laterCatalogs = ['20261207005100_university_announcements.sql'].map((file) =>
  readFileSync(join(__dirname, '../../../../supabase/migrations/', file), 'utf8'),
);

/** Parses `('key', 'description', grantable)` rows from the permission catalog inserts. */
function sqlCatalog(): { key: string; grantable: boolean }[] {
  return [migration, ...laterCatalogs].flatMap((sql) => {
    const block = sql.split('insert into public.permissions')[1]?.split(';')[0] ?? '';
    return [
      ...block.matchAll(/\(\s*'([a-z_]+\.[a-z_]+)',\s*'(?:[^']|'')*',\s*(true|false)\s*\)/g),
    ].map((m) => ({ key: m[1] ?? '', grantable: m[2] === 'true' }));
  });
}

describe('permission catalog', () => {
  it('matches the SQL migration exactly', () => {
    expect(sqlCatalog().map((p) => p.key)).toEqual([...PERMISSIONS]);
  });

  it('marks the same permissions as individually grantable', () => {
    const grantable = sqlCatalog()
      .filter((p) => p.grantable)
      .map((p) => p.key)
      .sort();
    expect(grantable).toEqual([...GRANTABLE_PERMISSIONS].sort());
  });
});

describe('role defaults (spec §9-§15)', () => {
  it('students cannot post, create events, or administer', () => {
    const s = new PermissionSet(ROLE_PERMISSIONS.student);
    expect(s.has('events.register')).toBe(true);
    expect(s.hasAny('posts.create', 'events.create', 'users.manage')).toBe(false);
  });

  it('only Active Members, Faculty, Staff and Active Alum can post (spec §26)', () => {
    const posters = Object.entries(ROLE_PERMISSIONS)
      .filter(
        ([role, perms]) =>
          role !== 'university_admin' && role !== 'owner' && perms.includes('posts.create'),
      )
      .map(([role]) => role)
      .sort();
    expect(posters).toEqual(['active_alum', 'active_member', 'faculty', 'staff']);
  });

  it('staff do not get university-wide analytics or approval authority', () => {
    const s = new PermissionSet(ROLE_PERMISSIONS.staff);
    expect(s.hasAny('analytics.view_university', 'applications.review_active_member')).toBe(false);
  });

  it('Friend Finder is for Students and Active Members only; Next Door also for Alumni (3400)', () => {
    const withFriendFinder = Object.entries(ROLE_PERMISSIONS)
      .filter(([, perms]) => perms.includes('community.friend_finder'))
      .map(([role]) => role)
      .sort();
    expect(withFriendFinder).toEqual(['active_member', 'owner', 'student', 'university_admin']);
    const withNextDoor = Object.entries(ROLE_PERMISSIONS)
      .filter(([, perms]) => perms.includes('community.next_door'))
      .map(([role]) => role)
      .sort();
    expect(withNextDoor).toEqual([
      'active_alum',
      'active_member',
      'alumni',
      'faculty',
      'owner',
      'staff',
      'student',
      'university_admin',
    ]);
    // The same change, in SQL.
    expect(audiences).toContain(
      "values ('alumni', 'community.next_door'), ('active_alum', 'community.next_door')",
    );
    expect(audiences).toContain("role in ('faculty', 'staff')");
  });

  it('the UI shows Friend Finder only to Students and Active Members who hold the permission', () => {
    expect(canUseFriendFinder('student', true)).toBe(true);
    expect(canUseFriendFinder('active_member', true)).toBe(true);
    expect(canUseFriendFinder('student', false)).toBe(false);
    expect(canUseFriendFinder('alumni', true, true)).toBe(true);
    expect(canUseFriendFinder('faculty', true, true)).toBe(true);
    expect(canUseFriendFinder('alumni', false, true)).toBe(false);
    for (const t of ['faculty', 'staff', 'alumni', 'active_alum', null, undefined])
      expect(canUseFriendFinder(t, true)).toBe(false);
    // The database enforces the same account types.
    expect(audiences).toContain("p_account_type in ('student', 'active_member')");
  });

  it('university admin holds every permission', () => {
    expect(new PermissionSet(ROLE_PERMISSIONS.university_admin).size).toBe(PERMISSIONS.length);
  });
});

describe('PermissionSet', () => {
  it('ignores unknown permission keys from the server', () => {
    const s = new PermissionSet(['events.view', 'future.feature']);
    expect(s.size).toBe(1);
    expect(isPermission('future.feature')).toBe(false);
  });

  it('empty set fails closed', () => {
    expect(PermissionSet.empty().has('events.view')).toBe(false);
  });
});

describe('owner role permissions', () => {
  it('gives owner every permission in the catalog', () => {
    expect(ROLE_PERMISSIONS.owner).toEqual(PERMISSIONS);
  });
});
