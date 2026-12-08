import { authErrorMessage } from '@/features/auth';
import type { Organization, OrganizationContact } from '@/types/database';

import {
  createOrganization,
  removeOrganizationLogo,
  saveOrganizationContact,
  updateOrganization,
  uploadOrganizationLogo,
} from './api';
import { contactChanged, type OrganizationContactFields, type OrganizationFields } from './form';

export interface SaveOrganizationInput {
  existing?: Organization;
  owner: { userId: string; universityId: string };
  fields: OrganizationFields;
  logoUri: string | null;
  removeLogo: boolean;
  contact: OrganizationContactFields;
  /** Contact details currently stored (to skip unchanged contact saves). */
  existingContact?: OrganizationContact | null;
}

/** Saves the profile, then the logo. A logo failure is returned so the screen can say so. */
export async function saveOrganization(
  input: SaveOrganizationInput,
): Promise<{ org: Organization; logoError: unknown; contactError: unknown }> {
  let org = input.existing
    ? await updateOrganization(input.existing.id, input.fields)
    : await createOrganization(input.fields, input.owner);
  let contactError: unknown = null;
  if (!input.existing || contactChanged(input.contact, input.existingContact ?? null)) {
    try {
      await saveOrganizationContact(org.id, input.contact);
    } catch (e) {
      contactError = e;
    }
  }
  try {
    if (input.logoUri) {
      const path = await uploadOrganizationLogo(org, input.logoUri);
      org = { ...org, logo_path: path };
    } else if (input.removeLogo && org.logo_path) {
      await removeOrganizationLogo(org);
      org = { ...org, logo_path: null };
    }
  } catch (logoError) {
    return { org, logoError, contactError };
  }
  return { org, logoError: null, contactError };
}

/** Friendly message for a failed save (duplicate names get their own). */
export function organizationSaveError(e: unknown): string {
  const code = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '';
  if (code === '23505') return 'An organization with that name already exists at your university.';
  return authErrorMessage(e);
}
