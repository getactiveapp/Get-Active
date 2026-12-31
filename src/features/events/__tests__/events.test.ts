import { describe, expect, it, jest } from '@jest/globals';

import {
  POPULAR_THRESHOLD,
  audienceText,
  dateWindowRange,
  expectedHostKind,
  isPopular,
  isValidTicketUrl,
  emptyEventForm,
  eventPhase,
  formatEventWhen,
  fromPickerDate,
  instantAt,
  mapsUrl,
  popularityText,
  rsvpLabel,
  shareMessage,
  spotsLeft,
  toPickerDate,
  validateEventForm,
  wallTimeIn,
  type EventFormValues,
} from '@/features/events';
import { describeReminders, normalizeReminderTimes } from '@/features/notifications/reminders';
import { notificationHref } from '@/features/notifications/routes';
import { linkHost, splitLinks } from '@/lib/links';

// The real scheme comes from app.config.ts at build time (getactive / getactive-dev).
jest.mock('expo-linking', () => ({
  createURL: (path: string) => `getactive-dev://${path.replace(/^\//, '')}`,
}));

const NY = 'America/New_York';

describe('campus time', () => {
  it('converts campus wall time to instants, across daylight saving', () => {
    expect(
      instantAt({ year: 2026, month: 12, day: 9, hour: 19, minute: 0 }, NY).toISOString(),
    ).toBe('2026-12-10T00:00:00.000Z');
    expect(
      instantAt({ year: 2026, month: 7, day: 4, hour: 21, minute: 30 }, NY).toISOString(),
    ).toBe('2026-07-05T01:30:00.000Z');
    expect(wallTimeIn(new Date('2026-12-10T00:00:00Z'), NY)).toEqual({
      year: 2026,
      month: 12,
      day: 9,
      hour: 19,
      minute: 0,
    });
  });

  it('round-trips picker values through campus time', () => {
    const at = new Date('2026-12-10T00:00:00Z');
    expect(fromPickerDate(toPickerDate(at, NY), NY).toISOString()).toBe(at.toISOString());
    expect(
      fromPickerDate(toPickerDate(at, 'America/Los_Angeles'), 'America/Los_Angeles').toISOString(),
    ).toBe(at.toISOString());
  });

  it('formats event times in campus time', () => {
    expect(formatEventWhen('2026-12-10T00:00:00Z', '2026-12-10T02:00:00Z', NY)).toBe(
      'Wed, Dec 9 · 7:00 PM – 9:00 PM',
    );
    expect(formatEventWhen('2026-12-10T03:00:00Z', '2026-12-10T06:00:00Z', NY)).toBe(
      'Wed, Dec 9, 10:00 PM – Thu, Dec 10, 1:00 AM',
    );
  });

  it('builds date filter windows', () => {
    // Monday Dec 7 2026, 2 PM Eastern.
    const now = new Date('2026-12-07T19:00:00Z');
    expect(dateWindowRange('upcoming', NY, now)).toEqual({});
    expect(dateWindowRange('today', NY, now)).toEqual({
      after: now.toISOString(),
      before: '2026-12-08T05:00:00.000Z',
    });
    expect(dateWindowRange('weekend', NY, now)).toEqual({
      after: '2026-12-11T22:00:00.000Z', // Fri 5 PM
      before: '2026-12-14T05:00:00.000Z', // Mon 12 AM
    });
    // Saturday: the weekend has started.
    const saturday = new Date('2026-12-12T15:00:00Z');
    expect(dateWindowRange('weekend', NY, saturday)).toEqual({
      after: saturday.toISOString(),
      before: '2026-12-14T05:00:00.000Z',
    });
  });
});

const event = {
  id: 'e1',
  title: 'Hoops Night',
  status: 'published' as const,
  starts_at: '2026-12-10T00:00:00Z',
  ends_at: '2026-12-10T02:00:00Z',
  location_name: 'Beacom Gym',
  location_address: '1400 Brush Row Rd',
  capacity: 30,
  going_count: 25,
  registration_required: false,
};

describe('event status and popularity', () => {
  it('derives the phase', () => {
    expect(eventPhase(event, new Date('2026-12-09T00:00:00Z'))).toBe('upcoming');
    expect(eventPhase(event, new Date('2026-12-10T01:00:00Z'))).toBe('live');
    expect(eventPhase(event, new Date('2026-12-10T03:00:00Z'))).toBe('ended');
    expect(eventPhase({ ...event, status: 'cancelled' })).toBe('cancelled');
    expect(eventPhase({ ...event, status: 'draft' })).toBe('draft');
  });

  it('shows going counts and spots left', () => {
    expect(popularityText(event)).toBe('25 going · 5 spots left');
    expect(popularityText({ capacity: 2, going_count: 2 })).toBe('2 going · Full');
    expect(popularityText({ capacity: null, going_count: 0 })).toBe('');
    expect(spotsLeft({ capacity: null, going_count: 4 })).toBeNull();
  });

  it('calls an event Popular at 100 or more going', () => {
    expect(POPULAR_THRESHOLD).toBe(100);
    expect(isPopular({ going_count: 99 })).toBe(false);
    expect(isPopular({ going_count: 100 })).toBe(true);
    expect(isPopular(event)).toBe(false);
  });

  it('says who can see an event (alumni rule)', () => {
    expect(expectedHostKind('faculty', false)).toBe('university');
    expect(expectedHostKind('staff', false)).toBe('university');
    expect(expectedHostKind('student', true)).toBe('university');
    expect(expectedHostKind('active_member', false)).toBe('member');
    expect(expectedHostKind('active_alum', false)).toBe('university');
    expect(audienceText('university')).toContain('including alumni');
    expect(audienceText('member')).toContain(
      'Alumni only see events from Faculty, Staff, Active Alum and University Admins.',
    );
  });

  it('labels the RSVP button', () => {
    expect(rsvpLabel({ registration_required: true })).toBe('Register');
    expect(rsvpLabel({ registration_required: false })).toBe('I’m Going');
  });
});

describe('sharing and maps', () => {
  it('shares title, time, place and an app link', () => {
    const message = shareMessage(event, NY);
    expect(message).toContain('Hoops Night');
    expect(message).toContain('Wed, Dec 9 · 7:00 PM – 9:00 PM');
    expect(message).toContain('Beacom Gym');
    expect(message).toMatch(/Open in Get Active: getactive-dev:\/\/events\/e1$/);
  });

  it('builds maps links per platform', () => {
    expect(mapsUrl(event, 'ios')).toBe(
      'https://maps.apple.com/?q=Beacom%20Gym%2C%201400%20Brush%20Row%20Rd',
    );
    expect(mapsUrl({ location_name: 'Quad', location_address: null }, 'android')).toBe(
      'geo:0,0?q=Quad',
    );
  });

  it('notifications can open events, and only real event ids', () => {
    expect(notificationHref({ route: '/events/0e5f8c1a-1b2c-4d3e-8f90-123456789abc' })).toBe(
      '/events/0e5f8c1a-1b2c-4d3e-8f90-123456789abc',
    );
    expect(notificationHref({ route: '/events/../review-accounts' })).toBeNull();
    expect(notificationHref({ route: '/events/new' })).toBeNull();
  });
});

describe('event form validation', () => {
  const now = new Date('2026-12-07T19:00:00Z');
  const valid: EventFormValues = {
    ...emptyEventForm(),
    title: '  Hoops Night ',
    category: 'sports',
    tags: ['basketball'],
    startsAt: new Date('2026-12-10T00:00:00Z'),
    endsAt: new Date('2026-12-10T02:00:00Z'),
    locationName: 'Beacom Gym',
    locationAddress: '700 Wellington Ave, Chicago',
    description: 'Open gym night in the main court.',
    capacity: '30',
  };

  it('produces database fields from a valid form', () => {
    const { errors, fields } = validateEventForm(valid, { now });
    expect(errors).toEqual({});
    expect(fields).toEqual({
      title: 'Hoops Night',
      description: 'Open gym night in the main court.',
      category: 'sports',
      tags: ['basketball'],
      starts_at: '2026-12-10T00:00:00.000Z',
      ends_at: '2026-12-10T02:00:00.000Z',
      location_name: 'Beacom Gym',
      location_address: '700 Wellington Ave, Chicago',
      location_latitude: null,
      location_longitude: null,
      capacity: 30,
      registration_required: false,
      ticket_url: null,
      share_with_other_campuses: false,
      alumni_event: false,
      reunion_class_year: null,
      song_track_id: null,
      song_name: null,
      song_artist: null,
      song_artwork_url: null,
      song_preview_url: null,
      song_apple_music_url: null,
      song_spotify_url: null,
      song_youtube_music_url: null,
    });
  });

  it('reports every problem', () => {
    const { errors, fields } = validateEventForm(
      {
        ...valid,
        title: 'x',
        category: null,
        startsAt: new Date('2026-12-01T00:00:00Z'),
        endsAt: new Date('2026-11-30T00:00:00Z'),
        locationName: '',
        locationAddress: '',
        description: '',
        capacity: '0',
      },
      { now },
    );
    expect(fields).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(
      [
        'capacity',
        'category',
        'description',
        'endsAt',
        'locationAddress',
        'locationName',
        'startsAt',
        'title',
      ].sort(),
    );
  });

  it('requires an address and a description so people always know where to go', () => {
    const noAddress = validateEventForm({ ...valid, locationAddress: '  ' }, { now });
    expect(noAddress.fields).toBeNull();
    expect(noAddress.errors.locationAddress).toBe(
      'Add the street address so people know where to go.',
    );
    const shortAddress = validateEventForm({ ...valid, locationAddress: 'Gym' }, { now });
    expect(shortAddress.errors.locationAddress).toBeDefined();
    const noDescription = validateEventForm({ ...valid, description: 'Short' }, { now });
    expect(noDescription.fields).toBeNull();
    expect(noDescription.errors.description).toBe(
      'Add a short description of what it is and where it’s happening.',
    );
  });

  it('limits length and capacity against people already going', () => {
    expect(
      validateEventForm({ ...valid, endsAt: new Date('2026-12-30T00:00:00Z') }, { now }).errors
        .endsAt,
    ).toMatch(/14 days/);
    expect(
      validateEventForm(
        { ...valid, capacity: '10' },
        { now, existing: { starts_at: valid.startsAt!.toISOString(), going_count: 12 } },
      ).errors.capacity,
    ).toMatch(/12 people/);
  });

  it('lets an unchanged start time stay put when editing a running event', () => {
    const started = new Date('2026-12-07T18:00:00Z');
    const form = { ...valid, startsAt: started, endsAt: new Date('2026-12-07T21:00:00Z') };
    expect(validateEventForm(form, { now }).errors.startsAt).toBeDefined();
    expect(
      validateEventForm(form, {
        now,
        existing: { starts_at: started.toISOString(), going_count: 0 },
      }).errors.startsAt,
    ).toBeUndefined();
  });
});

describe('ticket links and description links', () => {
  it('accepts only full https links up to 500 characters', () => {
    expect(isValidTicketUrl('https://posh.vip/e/spring-fling?ref=ga')).toBe(true);
    expect(isValidTicketUrl('https://www.eventbrite.com/e/123')).toBe(true);
    expect(isValidTicketUrl('http://posh.vip/e/x')).toBe(false);
    expect(isValidTicketUrl('javascript:alert(1)')).toBe(false);
    expect(isValidTicketUrl('https://localhost')).toBe(false);
    expect(isValidTicketUrl('posh.vip/e/x')).toBe(false);
    expect(isValidTicketUrl(`https://eventbrite.com/${'a'.repeat(500)}`)).toBe(false);
  });

  it('validates the ticket link in the form and stores it trimmed', () => {
    const base: EventFormValues = {
      ...emptyEventForm(),
      title: 'Spring Fling',
      category: 'lifestyle',
      startsAt: new Date('2026-12-10T00:00:00Z'),
      endsAt: new Date('2026-12-10T02:00:00Z'),
      locationName: 'Warehouse',
      locationAddress: '12 Warehouse Row, Chicago',
      description: 'Spring Fling at the warehouse.',
    };
    const now = new Date('2026-12-07T19:00:00Z');
    expect(
      validateEventForm({ ...base, ticketUrl: ' https://posh.vip/e/fling ' }, { now }).fields
        ?.ticket_url,
    ).toBe('https://posh.vip/e/fling');
    expect(validateEventForm({ ...base, ticketUrl: 'posh.vip' }, { now }).errors.ticketUrl).toBe(
      'Use the full link, starting with https://',
    );
    expect(validateEventForm({ ...base, ticketUrl: '' }, { now }).fields?.ticket_url).toBeNull();
  });

  it('finds web links in text', () => {
    expect(
      splitLinks('Tickets at https://posh.vip/e/fling. See www.csu.edu/rec, or call.'),
    ).toEqual([
      { text: 'Tickets at ' },
      { text: 'https://posh.vip/e/fling', url: 'https://posh.vip/e/fling' },
      { text: '. See ' },
      { text: 'www.csu.edu/rec', url: 'https://www.csu.edu/rec' },
      { text: ', or call.' },
    ]);
    expect(splitLinks('No links here')).toEqual([{ text: 'No links here' }]);
    expect(splitLinks('javascript:alert(1) ftp://x.y')).toEqual([
      { text: 'javascript:alert(1) ftp://x.y' },
    ]);
    expect(linkHost('https://www.Eventbrite.com/e/1')).toBe('eventbrite.com');
  });
});

describe('reminder times', () => {
  it('keeps only offered times, longest first', () => {
    expect(normalizeReminderTimes([15, 60, 1440, 60, 30])).toEqual([1440, 60, 15]);
    expect(normalizeReminderTimes([])).toEqual([]);
  });

  it('describes what you will hear', () => {
    expect(describeReminders([60])).toBe('1 hour before it starts, and when it starts');
    expect(describeReminders([15, 1440, 60])).toBe(
      '1 day, 1 hour and 15 minutes before it starts, and when it starts',
    );
    expect(describeReminders([])).toBe('when it starts');
  });
});
