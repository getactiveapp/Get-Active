import { describe, expect, it } from '@jest/globals';

import type { Profile } from '@/types/database';

import { profileFormFrom, profileUpdate, validateProfileForm } from '../profile-form';

const faculty: Profile = {
  id: 'u1',
  university_id: 'csu',
  account_type: 'faculty',
  verification_status: 'verified',
  verified_at: null,
  verification_note: null,
  display_name: 'Pat Prof',
  username: null,
  avatar_path: null,
  bio: '',
  job_title: 'Professor',
  graduation_year: null,
  major: null,
  created_at: '',
  updated_at: '',
};

describe('profile form', () => {
  it('round-trips a profile', () => {
    const form = profileFormFrom(faculty);
    expect(validateProfileForm(form, 'faculty')).toEqual({});
    expect(profileUpdate(form, 'faculty')).toEqual({
      display_name: 'Pat Prof',
      username: null,
      bio: '',
      job_title: 'Professor',
      graduation_year: null,
      major: null,
    });
  });

  it('never sends privileged columns', () => {
    const update = profileUpdate(profileFormFrom(faculty), 'faculty');
    expect(Object.keys(update)).not.toEqual(
      expect.arrayContaining(['account_type', 'verification_status', 'university_id']),
    );
  });

  it('validates username, job title and alumni year', () => {
    const form = { ...profileFormFrom(faculty), username: 'a b', jobTitle: ' ' };
    expect(Object.keys(validateProfileForm(form, 'faculty')).sort()).toEqual([
      'jobTitle',
      'username',
    ]);
    expect(validateProfileForm({ ...form, username: '', jobTitle: '' }, 'alumni')).toEqual({
      graduationYear: 'Enter your graduation year.',
    });
  });
});
