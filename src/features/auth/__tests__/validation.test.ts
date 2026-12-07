/// <reference types="node" />
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { UniversityEmailRule } from '@/types/database';

import {
  emailMatchesRule,
  isAllowedSignUpEmail,
  passwordProblem,
  signUpMetadata,
  validateSignUp,
  type SignUpForm,
} from '../validation';

const CSU = 'csu-id';
const migration = readFileSync(
  join(
    __dirname,
    '../../../../supabase/migrations/20261207000600_university_email_rules_and_signup.sql',
  ),
  'utf8',
);

/** The CSU rules exactly as the migration seeds them. */
function migrationRules(): UniversityEmailRule[] {
  const block = migration.split('cross join (values')[1]?.split(') as r(')[0] ?? '';
  return [...block.matchAll(/\('(\w+)',\s*(null|'([^']*)'),\s*'([^']+)'\)/g)].map((m, i) => ({
    id: `rule-${i}`,
    university_id: CSU,
    account_type: m[1] as UniversityEmailRule['account_type'],
    domain: 'centralstate.edu',
    required_local_suffix: m[3] ?? null,
    example: m[4] ?? '',
    created_at: '',
  }));
}
const rules = migrationRules();

describe('Central State email rules (mirrors private.email_matches_rule)', () => {
  it('reads three rules from the migration', () => {
    expect(rules.map((r) => [r.account_type, r.required_local_suffix])).toEqual([
      ['student', '.csu'],
      ['faculty', null],
      ['staff', null],
    ]);
  });

  it.each([
    ['jdoe.csu@centralstate.edu', 'student', true],
    ['  JDoe.CSU@CentralState.EDU ', 'student', true],
    ['jdoe@centralstate.edu', 'student', false],
    ['.csu@centralstate.edu', 'student', false],
    ['jdoe.csu@centralstate.edu.evil.com', 'student', false],
    ['jdoe.csu@mail.centralstate.edu', 'student', false],
    ['jdoe.csu@gmail.com', 'student', false],
    ['jdoe@centralstate.edu', 'faculty', true],
    ['jdoe@centralstate.edu', 'staff', true],
    ['jdoe.csu@centralstate.edu', 'faculty', false],
    ['jdoe.csu@centralstate.edu', 'staff', false],
    ['jdoe@gmail.com', 'faculty', false],
  ] as const)('%s as %s → %s', (email, type, expected) => {
    expect(emailMatchesRule(email, type, rules)).toBe(expected);
  });

  it('alumni may use any well-formed email; nothing else can sign up directly', () => {
    expect(isAllowedSignUpEmail('me@gmail.com', 'alumni', rules)).toBe(true);
    expect(isAllowedSignUpEmail('not-an-email', 'alumni', rules)).toBe(false);
    expect(emailMatchesRule('jdoe.csu@centralstate.edu', 'active_member', rules)).toBe(false);
  });
});

describe('passwordProblem (mirrors supabase/config.jsonc)', () => {
  it('requires 10+ chars with upper, lower and digit', () => {
    expect(passwordProblem('Short1a')).toMatch(/10 characters/);
    expect(passwordProblem('alllowercase1')).toMatch(/uppercase/);
    expect(passwordProblem('NoDigitsHere')).toMatch(/number/);
    expect(passwordProblem('Marauders2026')).toBeNull();
  });
});

describe('validateSignUp', () => {
  const base: SignUpForm = {
    accountType: 'student',
    universityId: CSU,
    displayName: 'Jo Doe',
    email: 'jdoe.csu@centralstate.edu',
    password: 'Marauders2026',
    confirmPassword: 'Marauders2026',
    jobTitle: '',
    graduationYear: '',
  };
  const now = new Date('2026-12-07T12:00:00Z');

  it('accepts a valid student', () => {
    expect(validateSignUp(base, rules, now)).toEqual({});
  });

  it('rejects a student using a plain employee address', () => {
    expect(validateSignUp({ ...base, email: 'jdoe@centralstate.edu' }, rules, now).email).toMatch(
      /student email/,
    );
  });

  it('requires a job title for faculty and staff, and an employee address', () => {
    const faculty = { ...base, accountType: 'faculty' as const };
    const errors = validateSignUp(faculty, rules, now);
    expect(errors.jobTitle).toBeDefined();
    expect(errors.email).toMatch(/not a student address/);
    expect(
      validateSignUp(
        { ...faculty, email: 'jdoe@centralstate.edu', jobTitle: 'Professor' },
        rules,
        now,
      ),
    ).toEqual({});
  });

  it('requires a past graduation year for alumni', () => {
    const alum = { ...base, accountType: 'alumni' as const, email: 'jo@gmail.com' };
    expect(validateSignUp(alum, rules, now).graduationYear).toBeDefined();
    expect(
      validateSignUp({ ...alum, graduationYear: '2030' }, rules, now).graduationYear,
    ).toBeDefined();
    expect(validateSignUp({ ...alum, graduationYear: '2015' }, rules, now)).toEqual({});
  });

  it('flags missing university, short names and mismatched passwords', () => {
    const errors = validateSignUp(
      { ...base, universityId: null, displayName: 'J', confirmPassword: 'Different2026' },
      rules,
      now,
    );
    expect(Object.keys(errors).sort()).toEqual(['confirmPassword', 'displayName', 'universityId']);
  });

  it('builds the metadata private.handle_new_user() reads, without password or stray fields', () => {
    expect(signUpMetadata({ ...base, displayName: '  Jo Doe ', jobTitle: 'ignored' })).toEqual({
      account_type: 'student',
      university_id: CSU,
      display_name: 'Jo Doe',
    });
    expect(
      signUpMetadata({ ...base, accountType: 'staff', jobTitle: ' Coach ', graduationYear: '' }),
    ).toEqual({
      account_type: 'staff',
      university_id: CSU,
      display_name: 'Jo Doe',
      job_title: 'Coach',
    });
  });
});
