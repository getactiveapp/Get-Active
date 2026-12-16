/** Phase 13: moderation decision rules, suspension copy, standing parsing and export summary. */
import { describe, expect, it } from '@jest/globals';

import {
  actionsFor,
  exportSummary,
  parseStanding,
  permissionStateLabel,
  SUSPEND_OPTIONS,
  suspensionEndText,
  targetLabel,
  validateDecision,
} from '@/features/safety/labels';

describe('moderation decisions', () => {
  it('offers the actions that fit each report', () => {
    expect(actionsFor('post', true)).toEqual(['remove_post', 'warn', 'resolve', 'dismiss']);
    expect(actionsFor('event', true)).toEqual(['cancel_event', 'warn', 'resolve', 'dismiss']);
    expect(actionsFor('hype_man_reply', false)).toEqual(['resolve', 'dismiss']);
    expect(actionsFor('user', false)).toEqual(['resolve', 'dismiss']);
  });
  it('mirrors the server: a note for everything but dismiss', () => {
    expect(validateDecision('dismiss', '', null, true)).toBeNull();
    expect(validateDecision('warn', ' ', null, true)).toMatch(/note/);
    expect(validateDecision('warn', 'Be kind', null, true)).toBeNull();
    expect(validateDecision('warn', 'x'.repeat(501), null, true)).toMatch(/500/);
  });
  it('only suspends with a decision about a member and a real reason', () => {
    expect(validateDecision('dismiss', '', 3, true)).toMatch(/member/);
    expect(validateDecision('resolve', 'Fixed it', 3, false)).toMatch(/member/);
    expect(validateDecision('warn', 'Rude', 3, true)).toMatch(/5 characters/);
    expect(validateDecision('warn', 'Harassing', 0, true)).toBeNull();
  });
  it('lists the durations the server accepts', () => {
    expect(SUSPEND_OPTIONS.map((o) => o.value)).toEqual([null, 1, 3, 7, 30, 0]);
  });
  it('labels report targets', () => {
    expect(targetLabel('hype_man_reply')).toBe('HYPE MAN reply');
    expect(targetLabel('event')).toBe('Event');
  });
});

describe('account standing', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  it('describes when a suspension ends', () => {
    expect(suspensionEndText(null, now)).toMatch(/lifts it/);
    expect(suspensionEndText('2026-12-15T20:00:00Z', now)).toBe('Ends within a day');
    expect(suspensionEndText('2026-12-18T13:00:00Z', now)).toBe('Ends in 4 days');
    expect(suspensionEndText('2026-12-14T12:00:00Z', now)).toBe('Ended');
  });
  it('parses my_account_standing defensively', () => {
    expect(parseStanding(null)).toEqual({
      suspended: false,
      reason: null,
      endsAt: null,
      since: null,
      yardRestricted: false,
    });
    expect(parseStanding({ suspended: true, reason: 'Spam', ends_at: null }).suspended).toBe(true);
  });
});

describe('privacy screen helpers', () => {
  it('labels permission states in plain words', () => {
    expect(permissionStateLabel('denied')).toBe('Off');
    expect(permissionStateLabel('limited')).toBe('Selected photos only');
  });
  it('summarizes the export by non-empty section', () => {
    expect(
      exportSummary({ format: 'v1', posts: [1, 2], event_signups: [1], yard_bids: [] }),
    ).toEqual([
      { section: 'posts', count: 2 },
      { section: 'event signups', count: 1 },
    ]);
  });
});
