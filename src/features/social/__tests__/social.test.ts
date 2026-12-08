import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  FEED_SCOPES,
  NEXT_DOOR_TOPICS,
  REPORT_REASONS,
  nextDoorTopicLabel,
  postShareMessage,
  sharedSummary,
  validateReport,
} from '@/features/social/labels';

jest.mock('expo-linking', () => ({
  createURL: (path: string) => `getactive-dev://${path.replace(/^\//, '')}`,
}));

const migration = readFileSync(
  join(__dirname, '../../../../supabase/migrations/20261207003000_social.sql'),
  'utf8',
);

function enumValues(name: string): string[] {
  const m = new RegExp(`create type public\\.${name} as enum \\(([^;]+)\\);`).exec(migration);
  if (!m?.[1]) throw new Error(`enum ${name} not found`);
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1] ?? '');
}

describe('social labels mirror the database', () => {
  it('Next Door topics match the next_door_topic enum', () => {
    expect(NEXT_DOOR_TOPICS.map((t) => t.value)).toEqual(enumValues('next_door_topic'));
  });

  it('report reasons match the report_reason enum', () => {
    expect(REPORT_REASONS.map((r) => r.value)).toEqual(enumValues('report_reason'));
  });

  it('feed scopes are campus-based; there is no following feed', () => {
    const scopes = FEED_SCOPES.map((s) => s.value);
    expect(scopes).toEqual(['for_you', 'latest', 'school', 'organizations']);
    expect(scopes).not.toContain('following' as never);
    for (const s of [...scopes, 'next_door']) expect(migration).toContain(`'${s}'`);
  });

  it('labels topics', () => {
    expect(nextDoorTopicLabel('recommendation')).toBe('Recommendation');
    expect(nextDoorTopicLabel(null)).toBeNull();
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
