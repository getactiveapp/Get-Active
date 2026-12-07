import type { AccountType, UniversityEmailRule } from '@/types/database';

/**
 * Client-side mirror of the sign-up rules in
 * supabase/migrations/20261207000600_university_email_rules_and_signup.sql.
 * The database is authoritative (private.handle_new_user); these checks only
 * give people a clear message before the request is sent.
 */

/** Account types a person can choose when creating an account (spec §9-§14). */
export const SIGN_UP_ACCOUNT_TYPES = ['student', 'faculty', 'staff', 'alumni'] as const;
export type SignUpAccountType = (typeof SIGN_UP_ACCOUNT_TYPES)[number];

export function isSignUpAccountType(value: unknown): value is SignUpAccountType {
  return typeof value === 'string' && (SIGN_UP_ACCOUNT_TYPES as readonly string[]).includes(value);
}

export const ACCOUNT_TYPE_DESCRIPTIONS: Record<SignUpAccountType, string> = {
  student: 'Use your student email. You’re verified as soon as you confirm it.',
  faculty: 'Use your university email. A University Admin confirms your faculty role.',
  staff: 'Use your university email. A University Admin confirms your staff role.',
  alumni: 'Use any email. A University Admin confirms you graduated.',
};

/** Same minimum as supabase/config.jsonc (auth.password). */
export const PASSWORD_MIN_LENGTH = 10;

type RuleShape = Pick<UniversityEmailRule, 'account_type' | 'domain' | 'required_local_suffix'>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isEmailShaped(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizeEmail(email));
}

/** Mirrors private.email_matches_rule(). */
export function emailMatchesRule(
  email: string,
  accountType: AccountType,
  rules: readonly RuleShape[],
): boolean {
  const value = normalizeEmail(email);
  if (!/^[^@\s]+@[^@\s]+$/.test(value)) return false;
  const [local = '', domain = ''] = value.split('@');
  const sameDomain = rules.filter((r) => r.domain.toLowerCase() === domain);
  return sameDomain
    .filter((r) => r.account_type === accountType)
    .some((rule) => {
      const suffix = rule.required_local_suffix?.toLowerCase();
      if (suffix) return local.length > suffix.length && local.endsWith(suffix);
      return !sameDomain.some((other) => {
        const otherSuffix = other.required_local_suffix?.toLowerCase();
        return otherSuffix ? local.endsWith(otherSuffix) : false;
      });
    });
}

/** Mirrors public.check_signup_email(). */
export function isAllowedSignUpEmail(
  email: string,
  accountType: SignUpAccountType,
  rules: readonly RuleShape[],
): boolean {
  if (accountType === 'alumni') return isEmailShaped(email);
  return emailMatchesRule(email, accountType, rules);
}

export function emailRuleHint(
  accountType: SignUpAccountType,
  rules: readonly Pick<UniversityEmailRule, 'account_type' | 'example'>[],
): string {
  if (accountType === 'alumni') return 'Any email you check regularly.';
  const examples = rules.filter((r) => r.account_type === accountType).map((r) => r.example);
  return examples.length > 0 ? `For example ${examples.join(' or ')}` : 'Your university email.';
}

/** Mirrors the GoTrue policy in supabase/config.jsonc: lower + upper + digit. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Include an uppercase letter, a lowercase letter and a number.';
  }
  return null;
}

export interface SignUpForm {
  accountType: SignUpAccountType;
  universityId: string | null;
  displayName: string;
  email: string;
  password: string;
  confirmPassword: string;
  jobTitle: string;
  graduationYear: string;
}

export type SignUpErrors = Partial<Record<keyof SignUpForm, string>>;

export function validateSignUp(
  form: SignUpForm,
  rules: readonly UniversityEmailRule[],
  now: Date = new Date(),
): SignUpErrors {
  const errors: SignUpErrors = {};
  const universityRules = rules.filter((r) => r.university_id === form.universityId);

  if (!form.universityId) errors.universityId = 'Choose your university.';

  const name = form.displayName.trim();
  if (name.length < 2 || name.length > 80)
    errors.displayName = 'Enter your name (2-80 characters).';

  if (!isEmailShaped(form.email)) {
    errors.email = 'Enter a valid email address.';
  } else if (
    form.universityId &&
    !isAllowedSignUpEmail(form.email, form.accountType, universityRules)
  ) {
    errors.email =
      form.accountType === 'student'
        ? `Students sign up with their student email. ${emailRuleHint('student', universityRules)}.`
        : `${form.accountType === 'faculty' ? 'Faculty' : 'Staff'} sign up with their university email (not a student address). ${emailRuleHint(form.accountType, universityRules)}.`;
  }

  const pw = passwordProblem(form.password);
  if (pw) errors.password = pw;
  else if (form.password !== form.confirmPassword)
    errors.confirmPassword = 'Passwords don’t match.';

  if (
    (form.accountType === 'faculty' || form.accountType === 'staff') &&
    (form.jobTitle.trim().length === 0 || form.jobTitle.trim().length > 120)
  ) {
    errors.jobTitle = 'Enter your job title.';
  }

  const year = form.graduationYear.trim();
  if (form.accountType === 'alumni' && year.length === 0) {
    errors.graduationYear = 'Enter your graduation year.';
  } else if (year.length > 0) {
    const n = Number(year);
    const max = form.accountType === 'alumni' ? now.getFullYear() : now.getFullYear() + 8;
    if (!/^\d{4}$/.test(year) || n < 1900 || n > max) {
      errors.graduationYear = 'Enter a valid four-digit year.';
    }
  }
  return errors;
}

/** Metadata stored on the Auth user and read by private.handle_new_user(). */
export function signUpMetadata(form: SignUpForm): Record<string, string> {
  const meta: Record<string, string> = {
    account_type: form.accountType,
    university_id: form.universityId ?? '',
    display_name: form.displayName.trim(),
  };
  if (form.accountType === 'faculty' || form.accountType === 'staff') {
    meta.job_title = form.jobTitle.trim();
  }
  if (form.graduationYear.trim()) meta.graduation_year = form.graduationYear.trim();
  return meta;
}

/** Supabase Auth allows a new confirmation email for an address about once a minute. */
export const RESEND_COOLDOWN_SECONDS = 60;
