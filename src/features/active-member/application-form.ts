import type { TablesInsert } from '@/types/database';

export interface ApplicationForm {
  organizationName: string;
  organizationCategory: string;
  roleTitle: string;
  description: string;
  contactEmail: string;
}

export type ApplicationFormErrors = Partial<Record<keyof ApplicationForm, string>>;

export const EMPTY_APPLICATION: ApplicationForm = {
  organizationName: '',
  organizationCategory: '',
  roleTitle: '',
  description: '',
  contactEmail: '',
};

const between = (value: string, min: number, max: number) =>
  value.trim().length >= min && value.trim().length <= max;

/** Mirrors the active_member_applications column checks. */
export function validateApplication(form: ApplicationForm): ApplicationFormErrors {
  const errors: ApplicationFormErrors = {};
  if (!between(form.organizationName, 2, 120)) errors.organizationName = 'Use 2-120 characters.';
  if (!between(form.organizationCategory, 2, 60)) {
    errors.organizationCategory = 'Use 2-60 characters (e.g. Greek life, Club, Promoter).';
  }
  if (!between(form.roleTitle, 2, 80)) errors.roleTitle = 'Use 2-80 characters.';
  if (!between(form.description, 20, 2000)) {
    errors.description = 'Tell reviewers what you do in 20-2000 characters.';
  }
  const email = form.contactEmail.trim();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    errors.contactEmail = 'Enter a valid email or leave it blank.';
  }
  return errors;
}

export function applicationInsert(
  form: ApplicationForm,
  applicantId: string,
  universityId: string,
): TablesInsert<'active_member_applications'> {
  return {
    applicant_id: applicantId,
    university_id: universityId,
    organization_name: form.organizationName.trim(),
    organization_category: form.organizationCategory.trim(),
    applicant_role_title: form.roleTitle.trim(),
    description: form.description.trim(),
    contact_email: form.contactEmail.trim() || null,
  };
}
