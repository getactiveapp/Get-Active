import { describe, expect, it } from '@jest/globals';

import { checkInWindow, distanceMeters, formatDistance, MAX_ACCURACY_M, proximity } from '../geo';
import { CHECK_IN_OUTCOMES, isCheckInOutcome, outcomeMessage } from '../outcomes';

const centre = { latitude: 39.71, longitude: -83.88 };
const fence = { ...centre, radius_m: 100 };
// Same points as supabase/tests/attendance_test.sql
const at99 = { latitude: 39.7108903, longitude: -83.88 };
const at101 = { latitude: 39.7109083, longitude: -83.88 };

describe('attendance geo rules (mirror of public.check_in)', () => {
  it('measures distance like the database', () => {
    expect(Math.round(distanceMeters(centre, at99))).toBe(99);
    expect(Math.round(distanceMeters(centre, at101))).toBe(101);
    expect(distanceMeters(centre, centre)).toBe(0);
    // Wilberforce → Columbus is roughly 70 km
    expect(
      distanceMeters(centre, { latitude: 39.9612, longitude: -82.9988 }) / 1000,
    ).toBeGreaterThan(75);
  });

  it('inside, edge, outside, poor GPS and mock locations', () => {
    expect(proximity({ ...at99, accuracy: 10, mocked: false }, fence)).toEqual({
      state: 'inside',
      distance: 99,
    });
    expect(proximity({ ...at101, accuracy: 10, mocked: false }, fence)).toEqual({
      state: 'outside',
      distance: 101,
    });
    expect(proximity({ ...centre, accuracy: MAX_ACCURACY_M + 1, mocked: false }, fence).state).toBe(
      'low_accuracy',
    );
    expect(proximity({ ...centre, accuracy: null, mocked: false }, fence).state).toBe(
      'low_accuracy',
    );
    expect(proximity({ ...centre, accuracy: 5, mocked: true }, fence).state).toBe('mock_location');
  });

  it('opens before the start and closes at the end', () => {
    const ev = { starts_at: '2026-12-07T23:00:00Z', ends_at: '2026-12-08T01:00:00Z' };
    const f = { opens_minutes_before: 15 };
    expect(checkInWindow(ev, f, new Date('2026-12-07T22:44:00Z'))).toEqual({
      state: 'not_open',
      opensAt: new Date('2026-12-07T22:45:00Z'),
    });
    expect(checkInWindow(ev, f, new Date('2026-12-07T22:45:00Z')).state).toBe('open');
    expect(checkInWindow(ev, f, new Date('2026-12-08T01:00:00Z')).state).toBe('ended');
  });

  it('formats distances', () => {
    expect(formatDistance(42.4)).toBe('42 m');
    expect(formatDistance(1500)).toBe('1.5 km');
    expect(formatDistance(25400)).toBe('25 km');
  });

  it('explains every server outcome in plain language', () => {
    for (const outcome of CHECK_IN_OUTCOMES) {
      const m = outcomeMessage({ outcome, distanceM: 160, radiusM: 100, checkedInAt: null });
      expect(m.title.length).toBeGreaterThan(3);
      expect(m.message.length).toBeGreaterThan(10);
    }
    expect(
      outcomeMessage({ outcome: 'outside_area', distanceM: 160, radiusM: 100, checkedInAt: null })
        .message,
    ).toContain('about 160 m');
    expect(isCheckInOutcome('verified')).toBe(true);
    expect(isCheckInOutcome('hacked')).toBe(false);
  });
});
