import type { ComponentProps } from 'react';
import type Ionicons from '@expo/vector-icons/Ionicons';

import type { Permission } from '@/features/rbac';
import type { AccountType } from '@/types/database';

import type { QueueKey } from './parse';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface QueueMeta {
  label: string;
  /** One line under the label: what's waiting. */
  hint: string;
  route: string;
  icon: IconName;
}

/** Every review queue the moderation hub gathers, and where each one lives. */
export const QUEUE_META: Record<QueueKey, QueueMeta> = {
  pending_accounts: {
    label: 'Verify accounts',
    hint: 'Faculty, Staff and Alumni waiting for approval',
    route: '/review-accounts',
    icon: 'person-add-outline',
  },
  active_member_applications: {
    label: 'Active Member applications',
    hint: 'Students applying for creator tools',
    route: '/review-applications',
    icon: 'ribbon-outline',
  },
  content_reports: {
    label: 'Reports',
    hint: 'Reported posts, members, events and HYPE MAN replies',
    route: '/review-reports',
    icon: 'flag-outline',
  },
  yard_review: {
    label: 'The Yard review',
    hint: 'Held, appealed and reported listings',
    route: '/yard/review',
    icon: 'storefront-outline',
  },
  manual_check_ins: {
    label: 'Manual check-ins',
    hint: 'Check-ins sent without location',
    route: '/review-manual-check-ins',
    icon: 'location-outline',
  },
  organization_contacts: {
    label: 'Organization contacts',
    hint: 'Contact details waiting for approval',
    route: '/review-organization-contacts',
    icon: 'business-outline',
  },
  yard_restrictions: {
    label: 'Yard restrictions',
    hint: 'Members whose Yard access is paused',
    route: '/yard/review',
    icon: 'pause-circle-outline',
  },
  member_suspensions: {
    label: 'Paused accounts',
    hint: 'Members whose account is suspended',
    route: '/admin/suspensions',
    icon: 'hand-left-outline',
  },
};

/** Plain-language names for the permissions an admin can grant to one person. */
export const GRANT_LABELS: Record<string, { label: string; hint: string }> = {
  'events.manage_any': {
    label: 'Manage any event',
    hint: 'Edit, cancel and feature every event at the school',
  },
  'attendance.view_university': {
    label: 'See attendance for every event',
    hint: 'Who checked in, at any event',
  },
  'posts.moderate': { label: 'Moderate posts', hint: 'Review social reports' },
  'yard.moderate': {
    label: 'Moderate The Yard',
    hint: 'Review listings, reports and restrictions',
  },
  'analytics.view_university': {
    label: 'University analytics',
    hint: 'Campus-wide aggregate numbers',
  },
  'applications.review_active_member': {
    label: 'Review Active Member applications',
    hint: 'Approve or decline students applying for creator tools',
  },
  'moderation.manage': {
    label: 'Moderation and safety',
    hint: 'Social and Yard moderation queues',
  },
  'announcements.send': {
    label: 'Send university announcements',
    hint: 'Official announcements to the school, in the app and as pushes',
  },
};

export function grantLabel(permission: Permission | string): string {
  return GRANT_LABELS[permission]?.label ?? permission;
}

export const AUDIT_CATEGORIES: { key: string | null; label: string }[] = [
  { key: null, label: 'All' },
  { key: 'owner', label: 'Owners' },
  { key: 'admin', label: 'Admins' },
  { key: 'permission', label: 'Permissions' },
  { key: 'account', label: 'Accounts' },
  { key: 'affiliation', label: 'Verification' },
  { key: 'application', label: 'Applications' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'event', label: 'Events' },
  { key: 'organization', label: 'Organizations' },
  { key: 'report', label: 'Reports' },
  { key: 'post', label: 'Posts' },
  { key: 'yard', label: 'The Yard' },
  { key: 'announcement', label: 'Announcements' },
  { key: 'university', label: 'Settings' },
  { key: 'role', label: 'Role records' },
  { key: 'profile', label: 'Profile changes' },
];

const AUDIT_LABELS: Record<string, string> = {
  'announcement.sent': 'Announcement sent',
  'announcement.withdrawn': 'Announcement withdrawn',
  'account.deleted': 'Account deleted',
  'account.type_changed': 'Account type changed',
  'account.verification_removed': 'Verification removed',
  'account.verification_restored': 'Verification restored',
  'admin.appointed': 'University Admin appointed',
  'admin.removed': 'University Admin removed',
  'owner.appointed': 'Owner appointed',
  'owner.removed': 'Owner removed',
  'affiliation.approved': 'Account verified',
  'affiliation.rejected': 'Account declined',
  'application.approved': 'Active Member application approved',
  'application.rejected': 'Active Member application declined',
  'attendance.manual_approved': 'Manual check-in approved',
  'attendance.manual_rejected': 'Manual check-in rejected',
  'attendance.manual_requested': 'Manual check-in requested',
  'attendance.reinstated': 'Check-in restored',
  'attendance.revoked': 'Check-in removed',
  'event.cancelled': 'Event cancelled',
  'event.check_in_area_changed': 'Check-in area changed',
  'event.check_in_area_removed': 'Check-in area removed',
  'event.check_in_area_set': 'Check-in area set',
  'event.deleted': 'Event deleted',
  'event.edited': 'Event edited',
  'event.featured': 'Event featured',
  'event.unfeatured': 'Event unfeatured',
  'organization.contact_approved': 'Organization contact approved',
  'organization.contact_rejected': 'Organization contact rejected',
  'organization.contact_removed': 'Organization contact removed',
  'organization.contact_submitted': 'Organization contact submitted',
  'organization.deleted': 'Organization deleted',
  'organization.edited': 'Organization edited',
  'organization.limits_changed': 'Organization limits changed',
  'organization.officer_added': 'Officer added',
  'organization.restored': 'Organization restored',
  'organization.suspended': 'Organization suspended',
  'permission.granted': 'Permission granted',
  'permission.revoked': 'Permission removed',
  'post.deleted': 'Post deleted',
  'post.under_review': 'Post hidden for review',
  'profile.privileged_change': 'Role or verification changed',
  'report.dismiss': 'Report dismissed',
  'report.remove_post': 'Reported post removed',
  'report.resolve': 'Report resolved',
  'role.granted': 'Role record added',
  'role.revoked': 'Role record ended',
  'role.updated': 'Role record updated',
  'university.email_rule_added': 'Email rule added',
  'university.email_rule_changed': 'Email rule changed',
  'university.email_rule_removed': 'Email rule removed',
  'university.settings_changed': 'University settings changed',
  'yard.boundary_changed': 'Yard boundary changed',
  'yard.member_restricted': 'Yard access paused',
  'yard.restriction_lifted': 'Yard restriction lifted',
};

/** "yard.listing_published" → "Yard listing published" when there's no curated label. */
export function auditLabel(action: string): string {
  const known = AUDIT_LABELS[action];
  if (known) return known;
  const [scope = '', what = ''] = action.split('.');
  const text = `${scope} ${what}`.replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Account types an admin can switch between (Faculty <-> Staff only, enforced server-side). */
export const SWITCHABLE_TYPES: readonly AccountType[] = ['faculty', 'staff'];

/** Who gets the Dashboard tab. The server still checks every number it returns. */
export function canSeeDashboard(
  accountType: AccountType | null | undefined,
  has: (p: Permission) => boolean,
): boolean {
  return (
    accountType === 'faculty' ||
    accountType === 'staff' ||
    has('users.manage') ||
    has('analytics.view_university') ||
    has('moderation.manage')
  );
}

/** Verification state badges in the member directory and details. */
export const STATUS_BADGE = {
  verified: { label: 'Verified', tone: 'green' },
  pending: { label: 'Waiting', tone: 'yellow' },
  unverified: { label: 'Not verified', tone: 'neutral' },
  rejected: { label: 'Declined', tone: 'orange' },
} as const;
