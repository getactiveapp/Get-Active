import { describe, expect, it } from '@jest/globals';

import { greeting, hourIn } from '@/features/home/greeting';

describe('campus-time greeting', () => {
  // 2026-12-07 15:30 UTC is 10:30 in Wilberforce (EST) and 07:30 in Los Angeles.
  const at = new Date('2026-12-07T15:30:00Z');

  it('uses the university time zone, not the device clock', () => {
    expect(hourIn('America/New_York', at)).toBe(10);
    expect(hourIn('America/Los_Angeles', at)).toBe(7);
  });

  it('greets by first name for each part of the day', () => {
    expect(greeting('Jo Doe', 'America/New_York', at)).toBe('Good morning, Jo');
    expect(greeting('Jo', 'America/New_York', new Date('2026-12-07T19:00:00Z'))).toBe(
      'Good afternoon, Jo',
    );
    expect(greeting('Jo', 'America/New_York', new Date('2026-12-08T00:00:00Z'))).toBe(
      'Good evening, Jo',
    );
    expect(greeting('Jo', 'America/New_York', new Date('2026-12-08T07:00:00Z'))).toBe(
      'Up late, Jo',
    );
  });

  it('works without a name and with an unknown time zone', () => {
    expect(greeting('  ', 'America/New_York', at)).toBe('Good morning');
    expect(hourIn('Not/AZone', at)).toBe(at.getHours());
  });
});
