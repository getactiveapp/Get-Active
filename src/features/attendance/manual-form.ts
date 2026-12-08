import { emailMatchesRule, emailRuleHint, normalizeEmail } from '@/features/auth/validation';
import type { AccountType, UniversityEmailRule } from '@/types/database';

import type { ManualReason } from './outcomes';

/**
 * Manual check-in form (for phones with no usable location). Mirrors the checks in
 * public.manual_check_in (migration 2300) so people see problems before sending; the
 * database repeats every one of them.
 */
export interface ManualFormValues {
  fullName: string;
  classYear: string;
  studentEmail: string;
  reason: ManualReason | null;
}

export type ManualFormErrors = Partial<Record<keyof ManualFormValues, string>>;

export const EARLIEST_CLASS_YEAR = 1950;
/** Account types whose sign-up address is a school address that must be reused here. */
const SCHOOL_EMAIL_ACCOUNTS: readonly AccountType[] = [
  'student',
  'active_member',
  'faculty',
  'staff',
];

type RuleShape = Pick<
  UniversityEmailRule,
  'account_type' | 'domain' | 'required_local_suffix' | 'example'
>;

export function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function validateManualForm(
  values: ManualFormValues,
  context: {
    accountType: AccountType;
    accountEmail: string | null;
    rules: readonly RuleShape[];
    now?: Date;
  },
): {
  errors: ManualFormErrors;
  fields: {
    fullName: string;
    classYear: number;
    studentEmail: string;
    reason: ManualReason;
  } | null;
} {
  const errors: ManualFormErrors = {};
  const name = cleanName(values.fullName);
  if (
    name.length < 3 ||
    name.length > 100 ||
    !name.includes(' ') ||
    !/^\p{L}[\p{L} .'’-]*$/u.test(name)
  ) {
    errors.fullName = 'Enter your first and last name.';
  }

  const latest = (context.now ?? new Date()).getFullYear() + 8;
  const rawYear = values.classYear.trim();
  const year = Number(rawYear);
  if (!/^\d{4}$/.test(rawYear) || year < EARLIEST_CLASS_YEAR || year > latest) {
    errors.classYear = `Enter a four-digit year between ${EARLIEST_CLASS_YEAR} and ${latest}.`;
  }

  const email = normalizeEmail(values.studentEmail);
  // Faculty and staff use their own address rule; everyone else a student address.
  const ruleType: AccountType =
    context.accountType === 'faculty' || context.accountType === 'staff'
      ? context.accountType
      : 'student';
  if (!emailMatchesRule(email, ruleType, context.rules)) {
    errors.studentEmail = `That doesn’t look like a school email. ${emailRuleHint(
      ruleType === 'student' ? 'student' : ruleType,
      context.rules,
    )}.`;
  } else if (
    SCHOOL_EMAIL_ACCOUNTS.includes(context.accountType) &&
    context.accountEmail &&
    email !== normalizeEmail(context.accountEmail)
  ) {
    errors.studentEmail = 'Use the same school email you signed up to Get Active with.';
  }

  if (!values.reason) errors.reason = 'Tell us why location isn’t working.';

  if (Object.keys(errors).length > 0 || !values.reason) return { errors, fields: null };
  return {
    errors,
    fields: { fullName: name, classYear: year, studentEmail: email, reason: values.reason },
  };
}
