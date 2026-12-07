import { describe, expect, it } from '@jest/globals';

import { EMPTY_APPLICATION, applicationInsert, validateApplication } from '../application-form';

describe('Active Member application form', () => {
  it('requires the same lengths as the table checks', () => {
    expect(Object.keys(validateApplication(EMPTY_APPLICATION)).sort()).toEqual([
      'description',
      'organizationCategory',
      'organizationName',
      'roleTitle',
    ]);
  });

  it('builds a pending insert for the applicant only', () => {
    const form = {
      organizationName: ' Marauder Gaming ',
      organizationCategory: 'Club',
      roleTitle: 'President',
      description: 'Weekly tournaments open to every CSU student.',
      contactEmail: '',
    };
    expect(validateApplication(form)).toEqual({});
    expect(applicationInsert(form, 'me', 'csu')).toEqual({
      applicant_id: 'me',
      university_id: 'csu',
      organization_name: 'Marauder Gaming',
      organization_category: 'Club',
      applicant_role_title: 'President',
      description: 'Weekly tournaments open to every CSU student.',
      contact_email: null,
    });
    expect(validateApplication({ ...form, contactEmail: 'nope' }).contactEmail).toBeDefined();
  });
});
