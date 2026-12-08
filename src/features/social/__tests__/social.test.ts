import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

import { NEXT_DOOR_RADII } from '@/features/next-door/labels';
import {
  FEED_SCOPES,
  FRIEND_FINDER_ASK_MAX,
  FRIEND_FINDER_DAILY_LIKES,
  REPORT_REASONS,
  cardChips,
  newCountLabel,
  postShareMessage,
  sharedSummary,
  validateReport,
} from '@/features/social/labels';

jest.mock('expo-linking', () => ({
  createURL: (path: string) => `getactive-dev://${path.replace(/^\//, '')}`,
}));

const migrationsDir = join(__dirname, '../../../../supabase/migrations');
const migration = readFileSync(join(migrationsDir, '20261207003000_social.sql'), 'utf8');
const nextDoor = readFileSync(
  join(migrationsDir, '20261207003200_next_door_nearby_universities.sql'),
  'utf8',
);
const filters = readFileSync(
  join(migrationsDir, '20261207003400_next_door_filter_and_audiences.sql'),
  'utf8',
);
const discover = readFileSync(
  join(migrationsDir, '20261207003300_friend_finder_discover.sql'),
  'utf8',
);

function enumValues(name: string): string[] {
  const m = new RegExp(`create type public\\.${name} as enum \\(([^;]+)\\);`).exec(migration);
  if (!m?.[1]) throw new Error(`enum ${name} not found`);
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1] ?? '');
}

describe('social labels mirror the database', () => {
  it('report reasons match the report_reason enum', () => {
    expect(REPORT_REASONS.map((r) => r.value)).toEqual(enumValues('report_reason'));
  });

  it('feed scopes are campus-based; there is no following feed', () => {
    const scopes = FEED_SCOPES.map((s) => s.value);
    expect(scopes).toEqual(['for_you', 'latest', 'school', 'organizations']);
    expect(scopes).not.toContain('following' as never);
    for (const s of scopes) expect(nextDoor).toContain(`'${s}'`);
  });

  it('the old Next Door post topic is retired', () => {
    expect(nextDoor).toContain('drop column next_door_topic');
    expect(nextDoor).toContain('drop type public.next_door_topic');
  });

  it('Next Door filter radii are accepted by the database (null = all schools)', () => {
    expect(filters).toContain('p_radius_miles integer default null');
    expect(filters).toContain('p_radius_miles not between 1 and 500');
    expect(filters).toContain('drop column next_door_radius_miles');
    for (const miles of NEXT_DOOR_RADII) {
      expect(miles).toBeGreaterThanOrEqual(1);
      expect(miles).toBeLessThanOrEqual(500);
    }
  });

  it('Friend Finder limits match the database', () => {
    expect(discover).toContain(`char_length(ask_me_about) <= ${FRIEND_FINDER_ASK_MAX}`);
    expect(discover).toContain(`>= ${FRIEND_FINDER_DAILY_LIKES}`);
  });
});

describe('Friend Finder card helpers', () => {
  it('puts shared interests first and counts the rest', () => {
    const { chips, overflow } = cardChips(
      ['Music', 'Food', 'Tech', 'Dance', 'Art'],
      ['Tech', 'Art'],
    );
    expect(chips).toEqual([
      { label: 'Tech', shared: true },
      { label: 'Art', shared: true },
      { label: 'Music', shared: false },
    ]);
    expect(overflow).toBe(2);
  });

  it('shows the real unseen count', () => {
    expect(newCountLabel(0)).toBeNull();
    expect(newCountLabel(3)).toBe('3 new');
    expect(newCountLabel(150)).toBe('99+ new');
  });
});

describe('validateReport', () => {
  it('needs a reason, and details for "other"', () => {
    expect(validateReport(null, '')).toBe('Choose what’s wrong.');
    expect(validateReport('other', '  ')).toBe('Tell us what’s wrong.');
    expect(validateReport('spam', '')).toBeNull();
    expect(validateReport('spam', 'x'.repeat(501))).toMatch(/under 500/);
  });
});

describe('sharing helpers', () => {
  it('builds a share message with a deep link and trims long posts', () => {
    const msg = postShareMessage({ id: 'p1', body: 'a'.repeat(300) }, 'Robotics Club');
    expect(msg).toContain('Robotics Club on Get Active:');
    expect(msg).toContain('/posts/p1');
    expect(msg).toContain('…');
  });

  it('summarizes shared interests', () => {
    expect(sharedSummary(['Music'])).toBe('Music');
    expect(sharedSummary(['Music', 'Tech', 'Dance', 'Food'])).toBe('Music, Tech +2');
  });
});
