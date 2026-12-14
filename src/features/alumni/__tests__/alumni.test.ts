import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  INDUSTRIES,
  formatMembershipDate,
  alumniProfileToForm,
  emptyAlumniProfile,
  industryLabel,
  isAlumniAccount,
  isCurrentMembership,
  membershipSourceLabel,
  parseAlumniAnalytics,
  parseAlumniHub,
  studySummary,
  validateAlumniProfile,
  workSummary,
} from '@/features/alumni';
import { emptyEventForm, validateEventForm } from '@/features/events';

const migrationsDir = join(__dirname, '../../../../supabase/migrations');
const profilesSql = readFileSync(
  join(migrationsDir, '20261207004600_alumni_profiles_and_network.sql'),
  'utf8',
);

describe('Alumni profile form', () => {
  it('trims text, turns blanks into null and keeps the network opt-in', () => {
    const r = validateAlumniProfile({
      ...emptyAlumniProfile(),
      degree: '  B.S. ',
      major: 'Computer   Science',
      employer: '   ',
      industry: 'technology',
      showInNetwork: true,
    });
    expect(r.fields).toEqual({
      degree: 'B.S.',
      major: 'Computer Science',
      current_city: null,
      industry: 'technology',
      employer: null,
      position: null,
      show_in_network: true,
    });
  });

  it('rejects fields over the database limits', () => {
    const r = validateAlumniProfile({
      ...emptyAlumniProfile(),
      major: 'x'.repeat(81),
      employer: 'y'.repeat(121),
    });
    expect(r.fields).toBeNull();
    expect(r.errors.major).toMatch(/80/);
    expect(r.errors.employer).toMatch(/120/);
  });

  it('is off the network by default and drops unknown industries from old rows', () => {
    expect(emptyAlumniProfile().showInNetwork).toBe(false);
    const v = alumniProfileToForm({
      degree: null,
      major: 'Music',
      current_city: null,
      industry: 'astrology',
      employer: null,
      position: null,
      show_in_network: true,
    });
    expect(v.industry).toBeNull();
    expect(v.major).toBe('Music');
  });

  it('keeps the industry list in sync with the database check', () => {
    for (const i of INDUSTRIES) expect(profilesSql).toContain(`'${i.key}'`);
    expect(industryLabel('healthcare')).toBe('Healthcare');
    expect(industryLabel('nope')).toBeNull();
  });
});

describe('Alumni helpers', () => {
  it('shows the year on membership dates', () => {
    expect(formatMembershipDate('2027-12-14T18:00:00Z', 'America/New_York')).toBe('Dec 14, 2027');
    expect(formatMembershipDate('2027-01-01T03:00:00Z', 'America/New_York')).toBe('Dec 31, 2026');
  });

  it('knows which accounts use the alumni experience', () => {
    expect(isAlumniAccount('alumni')).toBe(true);
    expect(isAlumniAccount('active_alum')).toBe(true);
    expect(isAlumniAccount('student')).toBe(false);
    expect(isAlumniAccount(null)).toBe(false);
  });

  it('summarises study and work for network cards', () => {
    expect(studySummary('B.S.', 'Biology')).toBe('B.S. · Biology');
    expect(studySummary(null, '')).toBeNull();
    expect(workSummary('Engineer', 'Acme')).toBe('Engineer at Acme');
    expect(workSummary(null, 'Acme')).toBe('Acme');
    expect(workSummary(null, null)).toBeNull();
  });

  it('treats only active, started, unexpired memberships as current', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    const base = { status: 'active', starts_at: '2026-12-01T00:00:00Z', ends_at: null };
    expect(isCurrentMembership(base, now)).toBe(true);
    expect(isCurrentMembership({ ...base, ends_at: '2026-12-14T11:00:00Z' }, now)).toBe(false);
    expect(isCurrentMembership({ ...base, status: 'past_due' }, now)).toBe(false);
    expect(isCurrentMembership({ ...base, starts_at: '2026-12-20T00:00:00Z' }, now)).toBe(false);
  });

  it('labels membership sources', () => {
    expect(membershipSourceLabel('complimentary')).toMatch(/Complimentary/);
    expect(membershipSourceLabel('stripe')).toBe('Paid subscription');
    expect(membershipSourceLabel('weird')).toBe('Membership');
  });
});

describe('Alumni parsers', () => {
  it('parses the hub defensively', () => {
    const hub = parseAlumniHub({
      account_type: 'alumni',
      graduation_year: 2015,
      in_network: true,
      has_alumni_profile: true,
      network_count: '12',
      classmates_in_network: 3,
      membership: null,
      upcoming_events: [
        {
          id: 'e1',
          title: 'Homecoming',
          starts_at: 'a',
          ends_at: 'b',
          my_class: true,
          reunion_class_year: 2015,
        },
        { title: 'missing id' },
      ],
    });
    expect(hub.networkCount).toBe(12);
    expect(hub.upcomingEvents).toHaveLength(1);
    expect(hub.upcomingEvents[0]?.myClass).toBe(true);
    expect(hub.membership).toBeNull();
    expect(parseAlumniHub(null).upcomingEvents).toEqual([]);
  });

  it('parses analytics defensively', () => {
    const a = parseAlumniAnalytics({ alumni: 40, by_decade: [{ decade: 2010, members: 22 }] });
    expect(a.alumni).toBe(40);
    expect(a.byDecade).toEqual([{ decade: 2010, members: 22 }]);
    expect(parseAlumniAnalytics(undefined).topEvents).toEqual([]);
  });
});

describe('Alumni events in the event form', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const ok = {
    ...emptyEventForm(),
    title: 'Homecoming tailgate',
    description: 'Tailgate at the stadium lot before the game.',
    category: 'community' as const,
    startsAt: new Date('2027-01-10T18:00:00Z'),
    endsAt: new Date('2027-01-10T21:00:00Z'),
    locationName: 'Stadium lot',
    locationAddress: '1 University Way, Wilberforce, OH',
  };

  it('sends the alumni flag and reunion year', () => {
    const r = validateEventForm({ ...ok, alumniEvent: true, reunionYear: '2015' }, { now });
    expect(r.fields?.alumni_event).toBe(true);
    expect(r.fields?.reunion_class_year).toBe(2015);
  });

  it('drops the reunion year when it isn’t an alumni event', () => {
    const r = validateEventForm({ ...ok, alumniEvent: false, reunionYear: '2015' }, { now });
    expect(r.fields?.alumni_event).toBe(false);
    expect(r.fields?.reunion_class_year).toBeNull();
  });

  it('rejects future or malformed reunion years', () => {
    expect(
      validateEventForm({ ...ok, alumniEvent: true, reunionYear: '2030' }, { now }).errors
        .reunionYear,
    ).toBeTruthy();
    expect(
      validateEventForm({ ...ok, alumniEvent: true, reunionYear: '15' }, { now }).errors
        .reunionYear,
    ).toBeTruthy();
  });
});
