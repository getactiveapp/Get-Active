import type { Organization, OrganizationContact, TablesInsert } from '@/types/database';

import { isOrganizationCategory, type OrganizationCategory } from './categories';

export interface OrganizationFormValues {
  name: string;
  category: OrganizationCategory | '';
  description: string;
  contactEmail: string;
  contactPhone: string;
  websiteUrl: string;
  instagram: string;
}

export type OrganizationFormErrors = Partial<Record<keyof OrganizationFormValues, string>>;

export const ORGANIZATION_LIMITS = { name: 80, description: 2000, website: 300 } as const;

export function emptyOrganizationForm(): OrganizationFormValues {
  return {
    name: '',
    category: '',
    description: '',
    contactEmail: '',
    contactPhone: '',
    websiteUrl: '',
    instagram: '',
  };
}

export function organizationFormFrom(
  org: Organization,
  contact?: OrganizationContact | null,
): OrganizationFormValues {
  return {
    name: org.name,
    category: isOrganizationCategory(org.category) ? org.category : 'other',
    description: org.description,
    contactEmail: contact?.contact_email ?? '',
    contactPhone: contact?.contact_phone ?? '',
    websiteUrl: contact?.website_url ?? '',
    instagram: contact?.instagram_handle ?? '',
  };
}

const HTTPS_URL = /^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#][^\s]*)?$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[0-9][0-9 ().-]{6,19}$/;
const INSTAGRAM = /^[A-Za-z0-9._]{1,30}$/;

/** Mirrors the organizations table checks so people see problems before saving. */
export function validateOrganizationForm(v: OrganizationFormValues): OrganizationFormErrors {
  const errors: OrganizationFormErrors = {};
  const name = v.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > ORGANIZATION_LIMITS.name) {
    errors.name = `Use 2-${ORGANIZATION_LIMITS.name} characters.`;
  }
  if (!v.category) errors.category = 'Pick a category.';
  if (v.description.trim().length > ORGANIZATION_LIMITS.description) {
    errors.description = `Keep it under ${ORGANIZATION_LIMITS.description} characters.`;
  }
  const email = v.contactEmail.trim();
  if (email && (!EMAIL.test(email) || email.length > 254)) {
    errors.contactEmail = 'Enter a valid email or leave it blank.';
  }
  const phone = v.contactPhone.trim();
  if (phone && !PHONE.test(phone)) errors.contactPhone = 'Enter a phone number or leave it blank.';
  const url = v.websiteUrl.trim();
  if (url && (!HTTPS_URL.test(url) || url.length > ORGANIZATION_LIMITS.website)) {
    errors.websiteUrl = 'Use a full https:// link or leave it blank.';
  }
  const ig = v.instagram.trim().replace(/^@/, '');
  if (ig && !INSTAGRAM.test(ig))
    errors.instagram = 'Letters, numbers, periods and underscores only.';
  return errors;
}

export type OrganizationFields = Pick<
  TablesInsert<'organizations'>,
  'name' | 'category' | 'description'
>;

export type OrganizationContactFields = Pick<
  TablesInsert<'organization_contacts'>,
  'contact_email' | 'contact_phone' | 'website_url' | 'instagram_handle'
>;

export function organizationFields(v: OrganizationFormValues): OrganizationFields {
  return {
    name: v.name.trim().replace(/\s+/g, ' '),
    category: v.category || 'other',
    description: v.description.trim(),
  };
}

export function organizationContactFields(v: OrganizationFormValues): OrganizationContactFields {
  const blank = (s: string) => s.trim() || null;
  return {
    contact_email: blank(v.contactEmail),
    contact_phone: blank(v.contactPhone),
    website_url: blank(v.websiteUrl),
    instagram_handle: blank(v.instagram.replace(/^\s*@/, '')),
  };
}

export function hasContactDetails(c: OrganizationContactFields | OrganizationContact | null) {
  return Boolean(c && (c.contact_email || c.contact_phone || c.website_url || c.instagram_handle));
}

/** True when the form's contact details differ from what's stored. */
export function contactChanged(
  next: OrganizationContactFields,
  current: OrganizationContact | null,
): boolean {
  const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
  return (
    norm(next.contact_email) !== norm(current?.contact_email) ||
    norm(next.contact_phone) !== norm(current?.contact_phone) ||
    norm(next.website_url) !== norm(current?.website_url) ||
    norm(next.instagram_handle) !== norm(current?.instagram_handle)
  );
}

export function instagramUrl(handle: string): string {
  return `https://instagram.com/${encodeURIComponent(handle.replace(/^@/, ''))}`;
}
