import { describe, expect, it } from '@jest/globals';

import { validateManualForm, type ManualFormValues } from '../manual-form';

const rules = [
  {
    account_type: 'student',
    domain: 'csu.edu',
    required_local_suffix: '.s',
    example: 'jo.s@csu.edu',
  },
  {
    account_type: 'faculty',
    domain: 'csu.edu',
    required_local_suffix: null,
    example: 'jo@csu.edu',
  },
] as const;
const now = new Date('2026-12-07T12:00:00Z');
const valid: ManualFormValues = {
  fullName: '  Ana   Student ',
  classYear: '2028',
  studentEmail: ' Ana.S@CSU.edu ',
  reason: 'no_gps_signal',
};
const ctx = { accountType: 'student' as const, accountEmail: 'ana.s@csu.edu', rules, now };

describe('manual check-in form', () => {
  it('accepts a valid form and cleans it up', () => {
    const { errors, fields } = validateManualForm(valid, ctx);
    expect(errors).toEqual({});
    expect(fields).toEqual({
      fullName: 'Ana Student',
      classYear: 2028,
      studentEmail: 'ana.s@csu.edu',
      reason: 'no_gps_signal',
    });
  });

  it('asks for a first and last name', () => {
    expect(validateManualForm({ ...valid, fullName: 'Ana' }, ctx).errors.fullName).toBeDefined();
    expect(validateManualForm({ ...valid, fullName: '12 34' }, ctx).errors.fullName).toBeDefined();
  });

  it('checks the class year', () => {
    for (const bad of ['', '28', 'abcd', '1900', '2099']) {
      expect(validateManualForm({ ...valid, classYear: bad }, ctx).errors.classYear).toBeDefined();
    }
    expect(
      validateManualForm({ ...valid, classYear: '2034' }, ctx).errors.classYear,
    ).toBeUndefined();
  });

  it('applies the university’s student email rule', () => {
    const bad = validateManualForm({ ...valid, studentEmail: 'ana@gmail.com' }, ctx);
    expect(bad.fields).toBeNull();
    expect(bad.errors.studentEmail).toMatch(/school email/);
    expect(
      validateManualForm({ ...valid, studentEmail: 'ana@csu.edu' }, ctx).errors.studentEmail,
    ).toBeDefined();
  });

  it('must match the school email the account signed up with', () => {
    const other = validateManualForm({ ...valid, studentEmail: 'bob.s@csu.edu' }, ctx);
    expect(other.errors.studentEmail).toBe(
      'Use the same school email you signed up to Get Active with.',
    );
  });

  it('lets alumni use a student address that differs from their sign-up email', () => {
    const alumni = { ...ctx, accountType: 'alumni' as const, accountEmail: 'ana@gmail.com' };
    expect(validateManualForm(valid, alumni).errors).toEqual({});
  });

  it('needs a reason', () => {
    expect(validateManualForm({ ...valid, reason: null }, ctx).errors.reason).toBeDefined();
  });
});
