import { describe, expect, it } from '@jest/globals';

import { isCheckInOutcome, outcomeMessage } from '@/features/attendance/outcomes';
import { emptyEventForm, eventToForm, validateEventForm } from '@/features/events/form';
import type { Event } from '@/types/database';

function sampleEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: 'ev-1',
    university_id: 'uni-1',
    created_by: 'host-1',
    host_name: 'Campus Host',
    host_kind: 'member',
    organization_id: null,
    title: 'Homecoming Gala',
    description: 'Annual campus celebration in the main ballroom.',
    category: 'culture',
    tags: [],
    starts_at: '2027-02-01T18:00:00.000Z',
    ends_at: '2027-02-01T21:00:00.000Z',
    location_name: 'Student Center Ballroom',
    location_address: '1400 Brush Row Rd, Wilberforce, OH',
    location_latitude: 39.715,
    location_longitude: -83.88,
    image_path: null,
    capacity: 200,
    registration_required: true,
    require_door_code: false,
    status: 'published',
    going_count: 10,
    published_at: '2027-01-10T12:00:00.000Z',
    cancelled_at: null,
    cancellation_reason: null,
    rescheduled_at: null,
    ticket_url: null,
    share_with_other_campuses: false,
    alumni_event: false,
    reunion_class_year: null,
    under_review_at: null,
    created_at: '2027-01-10T12:00:00.000Z',
    updated_at: '2027-01-10T12:00:00.000Z',
    ...overrides,
  };
}

describe('Event rotating door code (F-12)', () => {
  it('recognizes all door-code check-in outcomes and returns friendly messages', () => {
    for (const outcome of [
      'door_code_required',
      'invalid_door_code',
      'door_code_rate_limited',
    ] as const) {
      expect(isCheckInOutcome(outcome)).toBe(true);
      const msg = outcomeMessage({ outcome, distanceM: null, radiusM: 100, checkedInAt: null });
      expect(msg.title.length).toBeGreaterThan(3);
      expect(msg.message.length).toBeGreaterThan(10);
    }
    expect(
      outcomeMessage({
        outcome: 'door_code_required',
        distanceM: null,
        radiusM: 100,
        checkedInAt: null,
      }).message,
    ).toContain('Ask the host for today’s door code');
  });

  it('defaults requireDoorCode to false on empty form and preserves it on edit', () => {
    expect(emptyEventForm().requireDoorCode).toBe(false);
    expect(eventToForm(sampleEvent({ require_door_code: true })).requireDoorCode).toBe(true);
    expect(eventToForm(sampleEvent({ require_door_code: false })).requireDoorCode).toBe(false);
  });

  it('emits require_door_code in validated event fields', () => {
    const form = eventToForm(sampleEvent({ require_door_code: true }));
    const { errors, fields } = validateEventForm(form, {
      now: new Date('2027-01-15T12:00:00.000Z'),
    });
    expect(errors).toEqual({});
    expect(fields?.require_door_code).toBe(true);
  });
});
