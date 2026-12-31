import type { AccountType, Profile, TablesUpdate } from '@/types/database';

export interface ProfileForm {
  displayName: string;
  username: string;
  bio: string;
  jobTitle: string;
  graduationYear: string;
  /** Major or program (optional; Friend Finder cards). */
  major: string;
}

export type ProfileFormErrors = Partial<Record<keyof ProfileForm, string>>;

export function profileFormFrom(p: Profile): ProfileForm {
  return {
    displayName: p.display_name,
    username: p.username ?? '',
    bio: p.bio,
    jobTitle: p.job_title ?? '',
    graduationYear: p.graduation_year ? String(p.graduation_year) : '',
    major: p.major ?? '',
  };
}

const needsJobTitle = (t: AccountType) => t === 'faculty' || t === 'staff';

/** Faculty and Staff have a job title instead of a major. */
export const showsMajor = (t: AccountType) => !needsJobTitle(t);
export const MAJOR_MAX = 80;

/** Mirrors the profiles table checks and private.guard_profile_update(). */
export function validateProfileForm(
  form: ProfileForm,
  accountType: AccountType,
): ProfileFormErrors {
  const errors: ProfileFormErrors = {};
  const name = form.displayName.trim();
  if (name.length < 2 || name.length > 80) errors.displayName = 'Use 2-80 characters.';
  const username = form.username.trim();
  if (username && !/^[a-zA-Z0-9_.]{3,30}$/.test(username)) {
    errors.username = '3-30 letters, numbers, underscores or periods.';
  }
  if (form.bio.length > 500) errors.bio = 'Keep your bio under 500 characters.';
  if (needsJobTitle(accountType) && (!form.jobTitle.trim() || form.jobTitle.trim().length > 120)) {
    errors.jobTitle = 'Enter your job title.';
  }
  const year = form.graduationYear.trim();
  if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100)) {
    errors.graduationYear = 'Enter a valid four-digit year.';
  }
  if (accountType === 'alumni' && !year) errors.graduationYear = 'Enter your graduation year.';
  if (form.major.trim().length > MAJOR_MAX) errors.major = `Keep it under ${MAJOR_MAX} characters.`;
  return errors;
}

/** Only the columns a member may edit (privileged columns are rejected by the backend). */
export function profileUpdate(
  form: ProfileForm,
  accountType: AccountType,
): TablesUpdate<'profiles'> {
  return {
    display_name: form.displayName.trim(),
    username: form.username.trim().toLowerCase() || null,
    bio: form.bio.trim(),
    job_title: needsJobTitle(accountType) ? form.jobTitle.trim() : null,
    graduation_year: form.graduationYear.trim() ? Number(form.graduationYear.trim()) : null,
    major: showsMajor(accountType) ? form.major.trim() || null : null,
  };
}
