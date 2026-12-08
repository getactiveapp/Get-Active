import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { signedUrl } from '@/lib/signed-url';
import { supabase } from '@/lib/supabase';
import type {
  Database,
  Event,
  Organization,
  OrganizationContact,
  OrganizationOfficer,
} from '@/types/database';

import { hasContactDetails, type OrganizationContactFields, OrganizationFields } from './form';

import { parseAnalytics, type CreatorAnalytics } from './analytics';

export const ORGANIZATIONS_PAGE_SIZE = 20;
export const ORGANIZATION_LOGO_BUCKET = 'organization-logos';
/** Logos are resized to a square of this size before upload (spec §50). */
export const ORGANIZATION_LOGO_SIZE = 512;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export interface OrganizationSearch {
  query?: string;
  category?: string | null;
  offset?: number;
  limit?: number;
}

/** public.search_organizations(): active organizations you may see (RLS applies). */
export async function searchOrganizations(
  search: OrganizationSearch = {},
): Promise<Organization[]> {
  const { data, error } = await client().rpc('search_organizations', {
    p_query: search.query?.trim() || undefined,
    p_category: search.category ?? undefined,
    p_limit: search.limit ?? ORGANIZATIONS_PAGE_SIZE,
    p_offset: search.offset ?? 0,
  });
  if (error) throw error;
  return data;
}

/** Organizations you own or are an officer of. */
export async function myOrganizations(): Promise<Organization[]> {
  const { data, error } = await client().rpc('my_organizations');
  if (error) throw error;
  return data;
}

export async function getOrganization(id: string): Promise<Organization | null> {
  const { data, error } = await client()
    .from('organizations')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function createOrganization(
  fields: OrganizationFields,
  owner: { userId: string; universityId: string },
): Promise<Organization> {
  const { data, error } = await client()
    .from('organizations')
    .insert({ ...fields, owner_id: owner.userId, university_id: owner.universityId })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateOrganization(
  id: string,
  changes: Partial<OrganizationFields>,
): Promise<Organization> {
  const { data, error } = await client()
    .from('organizations')
    .update(changes)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/** University Admins only (the database refuses anyone else). */
export async function setOrganizationSuspended(
  id: string,
  suspended: boolean,
  reason: string,
): Promise<Organization> {
  const { data, error } = await client()
    .from('organizations')
    .update(
      suspended
        ? { status: 'suspended', suspended_reason: reason.trim() }
        : { status: 'active', suspended_reason: null },
    )
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/**
 * Deleting an organization deletes its posts (cascade). Their photos and the logo are
 * removed from Storage first, while the rows still exist for the storage policies.
 */
export async function deleteOrganization(org: Pick<Organization, 'id' | 'logo_path'>) {
  const c = client();
  const { data: withImages, error: postsError } = await c
    .from('posts')
    .select('image_path')
    .eq('organization_id', org.id)
    .not('image_path', 'is', null)
    .limit(1000);
  if (postsError) throw postsError;
  const images = withImages.flatMap((p) => (p.image_path ? [p.image_path] : []));
  if (images.length) {
    const { error: imagesError } = await c.storage.from('post-images').remove(images);
    if (imagesError) throw imagesError;
  }
  if (org.logo_path) {
    const { error: removeError } = await c.storage
      .from(ORGANIZATION_LOGO_BUCKET)
      .remove([org.logo_path]);
    if (removeError) throw removeError;
  }
  const { data, error } = await c.from('organizations').delete().eq('id', org.id).select('id');
  if (error) throw error;
  if (data.length === 0) throw new Error('Only the owner or a University Admin can delete it.');
}

/** Events hosted by the organization that you can see (RLS applies; drafts only for managers). */
export async function listOrganizationEvents(orgId: string): Promise<Event[]> {
  const { data, error } = await client()
    .from('events')
    .select('*')
    .eq('organization_id', orgId)
    .order('starts_at', { ascending: true })
    .limit(100);
  if (error) throw error;
  return data;
}

export async function listOfficers(orgId: string): Promise<OrganizationOfficer[]> {
  const { data, error } = await client().rpc('organization_officers', {
    p_organization_id: orgId,
  });
  if (error) throw error;
  return data;
}

export async function addOfficer(orgId: string, username: string) {
  const { error } = await client().rpc('add_organization_officer', {
    p_organization_id: orgId,
    p_username: username.trim(),
  });
  if (error) throw error;
}

/** Owner/admin removes an officer, or an officer leaves. The owner can't be removed. */
export async function removeOfficer(orgId: string, userId: string) {
  const { data, error } = await client()
    .from('organization_members')
    .delete()
    .eq('organization_id', orgId)
    .eq('user_id', userId)
    .eq('role', 'officer')
    .select('user_id');
  if (error) throw error;
  if (data.length === 0) throw new Error('You can’t remove this person.');
}

export async function organizationAnalytics(orgId: string): Promise<CreatorAnalytics> {
  const { data, error } = await client().rpc('organization_analytics', {
    p_organization_id: orgId,
  });
  if (error) throw error;
  return parseAnalytics(data);
}

export async function myEventAnalytics(): Promise<CreatorAnalytics> {
  const { data, error } = await client().rpc('my_event_analytics');
  if (error) throw error;
  return parseAnalytics(data);
}

export function organizationLogoPath(
  org: Pick<Organization, 'id' | 'university_id'>,
  now: number = Date.now(),
): string {
  return `${org.university_id}/${org.id}/${now}.jpg`;
}

/** Resizes, uploads, points the organization at the new logo, then removes the old one. */
export async function uploadOrganizationLogo(
  org: Pick<Organization, 'id' | 'university_id' | 'logo_path'>,
  localUri: string,
): Promise<string> {
  const rendered = await ImageManipulator.manipulate(localUri)
    .resize({ width: ORGANIZATION_LOGO_SIZE, height: ORGANIZATION_LOGO_SIZE })
    .renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
  const body = await (await fetch(saved.uri)).arrayBuffer();

  const c = client();
  const path = organizationLogoPath(org);
  const { error: uploadError } = await c.storage
    .from(ORGANIZATION_LOGO_BUCKET)
    .upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (uploadError) throw uploadError;
  const { error: updateError } = await c
    .from('organizations')
    .update({ logo_path: path })
    .eq('id', org.id);
  if (updateError) {
    await c.storage.from(ORGANIZATION_LOGO_BUCKET).remove([path]);
    throw updateError;
  }
  if (org.logo_path && org.logo_path !== path) {
    const { error: removeError } = await c.storage
      .from(ORGANIZATION_LOGO_BUCKET)
      .remove([org.logo_path]);
    if (removeError) throw removeError;
  }
  return path;
}

export async function removeOrganizationLogo(org: Pick<Organization, 'id' | 'logo_path'>) {
  if (!org.logo_path) return;
  const c = client();
  const { error } = await c.from('organizations').update({ logo_path: null }).eq('id', org.id);
  if (error) throw error;
  const { error: removeError } = await c.storage
    .from(ORGANIZATION_LOGO_BUCKET)
    .remove([org.logo_path]);
  if (removeError) throw removeError;
}

export function organizationLogoUrl(path: string): Promise<string> {
  return signedUrl(ORGANIZATION_LOGO_BUCKET, path);
}

/** Organizations a member owns or is an officer of, that you can see. */
export async function listMemberOrganizations(userId: string): Promise<Organization[]> {
  const { data, error } = await client()
    .from('organization_members')
    .select('role, organization:organizations(*)')
    .eq('user_id', userId)
    .limit(20);
  if (error) throw error;
  return data.flatMap((row) => (row.organization ? [row.organization] : []));
}

// -----------------------------------------------------------------------------
// Contact details (migration 2800): stored separately so unapproved details are
// only readable by the organization's managers and University Admins (RLS).
// -----------------------------------------------------------------------------
export async function getOrganizationContact(orgId: string): Promise<OrganizationContact | null> {
  const { data, error } = await client()
    .from('organization_contacts')
    .select('*')
    .eq('organization_id', orgId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Saves contact details. The database sets them to pending for admin review
 * whenever they change. Clearing every field removes the contact details.
 */
export async function saveOrganizationContact(
  orgId: string,
  fields: OrganizationContactFields,
): Promise<void> {
  const c = client();
  if (!hasContactDetails(fields)) {
    const { error } = await c.from('organization_contacts').delete().eq('organization_id', orgId);
    if (error) throw error;
    return;
  }
  const { error } = await c
    .from('organization_contacts')
    .upsert({ ...fields, organization_id: orgId }, { onConflict: 'organization_id' });
  if (error) throw error;
}

/** University Admins only (checked by the database). Rejection needs a reason. */
export async function reviewOrganizationContact(
  orgId: string,
  approve: boolean,
  reason: string,
): Promise<void> {
  const { error } = await client().rpc('review_organization_contact', {
    p_organization_id: orgId,
    p_approve: approve,
    p_reason: reason.trim() || undefined,
  });
  if (error) throw error;
}

export type PendingOrganizationContact =
  Database['public']['Functions']['list_pending_organization_contacts']['Returns'][number];

/** University Admins: contact details waiting for review. */
export async function listPendingOrganizationContacts(): Promise<PendingOrganizationContact[]> {
  const { data, error } = await client().rpc('list_pending_organization_contacts');
  if (error) throw error;
  return data;
}

export interface OrganizationLimits {
  maxOrganizations: number;
  maxOfficers: number;
}

/** Officer limit (besides the owner) for one organization, based on its owner's limit. */
export async function organizationOfficerLimit(orgId: string): Promise<number> {
  const { data, error } = await client().rpc('organization_officer_limit', {
    p_organization_id: orgId,
  });
  if (error) throw error;
  return data ?? 5;
}

/** Limits that apply to the signed-in user (university default or personal override). */
export async function myOrganizationLimits(): Promise<OrganizationLimits> {
  const { data, error } = await client().rpc('my_organization_limits');
  if (error) throw error;
  const row = data?.[0];
  return { maxOrganizations: row?.max_organizations ?? 1, maxOfficers: row?.max_officers ?? 5 };
}
