import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ORGANIZATION_CATEGORIES,
  emptyOrganizationForm,
  formatRate,
  instagramUrl,
  isOrganizationCategory,
  organizationCategoryLabel,
  contactChanged,
  officerRoleLabel,
  organizationContactFields,
  organizationFields,
  parseAnalytics,
  showUpRate,
  validateOrganizationForm,
} from '@/features/organizations';
import type { OrganizationContact } from '@/types/database';

const valid = {
  ...emptyOrganizationForm(),
  name: '  Robotics   Club ',
  category: 'student_organization' as const,
};

describe('organization form', () => {
  it('accepts a minimal organization and normalises fields', () => {
    expect(validateOrganizationForm(valid)).toEqual({});
    expect(organizationFields(valid)).toEqual({
      name: 'Robotics Club',
      category: 'student_organization',
      description: '',
    });
    expect(organizationContactFields({ ...valid, instagram: ' @robo.club' })).toEqual({
      contact_email: null,
      contact_phone: null,
      website_url: null,
      instagram_handle: 'robo.club',
    });
  });

  it('mirrors the database checks', () => {
    const errors = validateOrganizationForm({
      ...valid,
      name: 'R',
      category: '',
      description: 'x'.repeat(2001),
      contactEmail: 'not-an-email',
      contactPhone: 'call me',
      websiteUrl: 'http://insecure.example.com',
      instagram: 'bad handle!',
    });
    expect(Object.keys(errors).sort()).toEqual(
      [
        'category',
        'contactEmail',
        'contactPhone',
        'description',
        'instagram',
        'name',
        'websiteUrl',
      ].sort(),
    );
    expect(
      validateOrganizationForm({
        ...valid,
        contactEmail: 'club@school.edu',
        contactPhone: '+1 (555) 123-4567',
        websiteUrl: 'https://robotics.school.edu/join?x=1',
        instagram: '@robo_club',
      }),
    ).toEqual({});
  });

  it('labels every category and builds Instagram links', () => {
    for (const c of ORGANIZATION_CATEGORIES) {
      expect(isOrganizationCategory(c.value)).toBe(true);
      expect(organizationCategoryLabel(c.value)).toBe(c.label);
    }
    expect(isOrganizationCategory('nope')).toBe(false);
    expect(instagramUrl('@robo.club')).toBe('https://instagram.com/robo.club');
  });
});

it('categories mirror the organizations.category check constraint', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../supabase/migrations/20261207002500_organizations.sql'),
    'utf8',
  );
  const check = /category\s+text not null check \(category in \(([^)]*)\)\)/.exec(sql);
  expect(check).not.toBeNull();
  const keys = [...(check?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  expect(keys.sort()).toEqual(ORGANIZATION_CATEGORIES.map((c) => c.value).sort());
});

describe('creator analytics', () => {
  it('parses the analytics payload defensively', () => {
    const a = parseAnalytics({
      events_published: 3,
      registrations: 10,
      check_ins: 7,
      past_registrations: 8,
      past_check_ins: 6,
      hype_man_tips: [
        { topic: 'posts', tip: 'You posted 2 times in the last 30 days.' },
        { topic: 'bad' },
      ],
      posts: 2,
      events: [
        {
          id: 'e1',
          title: 'Kickoff',
          starts_at: '2026-12-01T18:00:00Z',
          status: 'published',
          ended: true,
          capacity: null,
          registrations: 8,
          check_ins: 6,
          pending_check_ins: 1,
        },
      ],
    });
    expect(a.eventsPublished).toBe(3);
    expect(a.hypeManTips).toEqual([
      { topic: 'posts', tip: 'You posted 2 times in the last 30 days.' },
    ]);
    expect(a.eventsCancelled).toBe(0);
    expect(a.events[0]).toMatchObject({ title: 'Kickoff', ended: true, pendingCheckIns: 1 });
    expect(parseAnalytics({ events: 'bad' }).hypeManTips).toEqual([]);
    expect(parseAnalytics(null).events).toEqual([]);
  });

  it('computes a show-up rate only when there is something to compare', () => {
    expect(showUpRate(8, 6)).toBe(75);
    expect(showUpRate(0, 0)).toBeNull();
    expect(showUpRate(2, 5)).toBe(100);
    expect(formatRate(null)).toBe('—');
    expect(formatRate(75)).toBe('75%');
  });
});

describe('contact approval and officer labels (migration 2800)', () => {
  it('detects changed contact details, ignoring case and spaces', () => {
    const stored = {
      contact_email: 'club@example.com',
      contact_phone: null,
      website_url: null,
      instagram_handle: 'club',
    } as unknown as OrganizationContact;
    expect(
      contactChanged(
        {
          contact_email: ' CLUB@example.com ',
          contact_phone: null,
          website_url: null,
          instagram_handle: 'club',
        },
        stored,
      ),
    ).toBe(false);
    expect(
      contactChanged(
        {
          contact_email: 'new@example.com',
          contact_phone: null,
          website_url: null,
          instagram_handle: 'club',
        },
        stored,
      ),
    ).toBe(true);
    expect(contactChanged(organizationContactFields(emptyOrganizationForm()), null)).toBe(false);
  });

  it('labels Faculty and Staff officers as Advisors', () => {
    expect(officerRoleLabel('owner', 'faculty')).toBe('Owner');
    expect(officerRoleLabel('officer', 'active_member')).toBe('Officer');
    expect(officerRoleLabel('officer', 'faculty')).toBe('Advisor');
    expect(officerRoleLabel('officer', 'staff')).toBe('Advisor');
  });

  it('stores the organization limits as configurable values with defaults 1 and 5', () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../../../../supabase/migrations/20261207002800_organization_contact_review_limits_officers.sql',
      ),
      'utf8',
    );
    expect(sql).toMatch(/max_organizations_per_active_member integer not null default 1/);
    expect(sql).toMatch(/max_officers_per_organization integer not null default 5/);
    expect(sql).toMatch(/create table public.organization_limit_overrides/);
  });
});
