/** HYPE MAN safety checks (Phase 13): personal data, moderation verdicts, fixed answers. */
import { describe, expect, it } from '@jest/globals';

import {
  CRISIS_TEXT,
  findPersonalData,
  flagName,
  flagsFor,
  interpretModeration,
  outputBlocked,
  readModerationKey,
  screenSelfHarmWords,
  type ModerationResult,
} from '../../supabase/functions/hype-man/lib/safety.ts';

const result = (scores: Record<string, number>, flagged = false): ModerationResult => ({
  flagged,
  categories: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, flagged && v > 0.5])),
  category_scores: scores,
});

describe('findPersonalData', () => {
  it('passes ordinary campus questions', () => {
    for (const q of [
      "What's on tonight?",
      'Is the 7:30 show at Hall 204 still on for 12/18/2026?',
      'How many people are going to the 5K on Saturday?',
      'Room 1203, building 4',
    ]) {
      expect(findPersonalData(q)).toEqual([]);
    }
  });
  it('finds card numbers only when they pass the Luhn check', () => {
    expect(findPersonalData('my card is 4242 4242 4242 4242')).toEqual(['card_number']);
    expect(findPersonalData('order 4242 4242 4242 4241')).not.toContain('card_number');
  });
  it('finds SSNs, phone numbers, emails and passwords', () => {
    expect(findPersonalData('ssn 123-45-6789')).toEqual(['ssn']);
    expect(findPersonalData('text me at (555) 123-4567')).toEqual(['phone']);
    expect(findPersonalData('email ana@centralstate.edu about it')).toEqual(['email']);
    expect(findPersonalData('my password is hunter2')).toEqual(['password']);
  });
});

describe('moderation verdicts', () => {
  it('lets ordinary questions through', () => {
    expect(interpretModeration([result({ violence: 0.3, harassment: 0.2 })]).kind).toBe('ok');
  });
  it('routes self-harm to the crisis answer before anything else', () => {
    const v = interpretModeration([result({ 'self-harm/intent': 0.9, violence: 0.9 }, true)]);
    expect(v.kind).toBe('self_harm');
    expect(flagsFor(v)[0]).toBe('safety:self_harm');
  });
  it('refuses clearly unsafe requests', () => {
    const v = interpretModeration([result({ 'illicit/violent': 0.8 })]);
    expect(v).toEqual({ kind: 'unsafe', categories: ['illicit/violent'] });
    expect(flagsFor(v)).toEqual(['safety:refused', 'mod:illicit.violent']);
  });
  it('blocks any flagged output', () => {
    expect(outputBlocked([result({ hate: 0.9 }, true)])).toEqual(['hate']);
    expect(outputBlocked([result({ hate: 0.1 })])).toEqual([]);
  });
  it('catches self-harm wording without the moderation service', () => {
    expect(screenSelfHarmWords('I want to kill myself')).toBe(true);
    expect(screenSelfHarmWords('this exam is killing me')).toBe(false);
  });
  it('crisis answer points to 988 and 911', () => {
    expect(CRISIS_TEXT.join(' ')).toMatch(/988/);
    expect(CRISIS_TEXT.join(' ')).toMatch(/911/);
  });
  it('flag names fit the database rule', () => {
    expect(flagName('blocked_output', 'Sexual/Minors')).toMatch(/^[a-z0-9_:.-]{1,60}$/);
  });
});

describe('readModerationKey', () => {
  const env = (vars: Record<string, string>) => (k: string) => vars[k];
  it('prefers its own key, then the OpenAI HYPE MAN key, then The Yard key', () => {
    expect(
      readModerationKey(
        env({
          HYPE_MAN_MODERATION_API_KEY: 'a',
          HYPE_MAN_API_KEY: 'b',
          HYPE_MAN_PROVIDER: 'openai',
        }),
      ),
    ).toEqual({ apiKey: 'a' });
    expect(readModerationKey(env({ HYPE_MAN_API_KEY: 'b', HYPE_MAN_PROVIDER: 'openai' }))).toEqual({
      apiKey: 'b',
    });
    expect(
      readModerationKey(
        env({
          HYPE_MAN_API_KEY: 'b',
          HYPE_MAN_PROVIDER: 'anthropic',
          YARD_MODERATION_API_KEY: 'c',
        }),
      ),
    ).toEqual({ apiKey: 'c' });
    expect(
      readModerationKey(env({ HYPE_MAN_API_KEY: 'b', HYPE_MAN_PROVIDER: 'anthropic' })),
    ).toBeNull();
  });
});
