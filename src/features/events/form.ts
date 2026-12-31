import type { Event } from '@/types/database';

import { songFromEvent, songToColumns, type EventSong } from './songs';

import type { EventCategory, EventFields } from './api';

/** Mirrors the database checks (migrations 1100 and 1400) so people see problems before saving. */
export const EVENT_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  descriptionMin: 10,
  descriptionMax: 4000,
  locationMin: 2,
  locationMax: 120,
  addressMin: 5,
  addressMax: 200,
  tagsMax: 5,
  capacityMax: 100000,
  maxLengthDays: 14,
  cancellationReasonMax: 300,
  ticketUrlMax: 500,
} as const;

/** Same rule as the database: a full https:// address with a real domain. */
const TICKET_URL_PATTERN = /^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#]\S*)?$/;

export function isValidTicketUrl(value: string): boolean {
  return value.length <= EVENT_LIMITS.ticketUrlMax && TICKET_URL_PATTERN.test(value);
}

export interface EventFormValues {
  title: string;
  description: string;
  category: EventCategory | null;
  tags: string[];
  startsAt: Date | null;
  endsAt: Date | null;
  locationName: string;
  locationAddress: string;
  locationLatitude?: number | null;
  locationLongitude?: number | null;
  capacity: string;
  registrationRequired: boolean;
  ticketUrl: string;
  /** Next Door: let students at nearby Get Active campuses see it (off by default). */
  shareWithOtherCampuses: boolean;
  /** Phase 11: homecoming, reunion or alumni panel. School events only. */
  alumniEvent: boolean;
  /** Phase 11: optional reunion class year (needs alumniEvent). */
  reunionYear: string;
  /** Song from Apple's iTunes catalog attached to the event ("Add audio"). */
  song: EventSong | null;
}

export type EventFormErrors = Partial<Record<keyof EventFormValues, string>>;

export function emptyEventForm(): EventFormValues {
  return {
    title: '',
    description: '',
    category: null,
    tags: [],
    startsAt: null,
    endsAt: null,
    locationName: '',
    locationAddress: '',
    locationLatitude: null,
    locationLongitude: null,
    capacity: '',
    registrationRequired: false,
    ticketUrl: '',
    shareWithOtherCampuses: false,
    alumniEvent: false,
    reunionYear: '',
    song: null,
  };
}

export function eventToForm(event: Event): EventFormValues {
  return {
    title: event.title,
    description: event.description,
    category: event.category,
    tags: event.tags,
    startsAt: new Date(event.starts_at),
    endsAt: new Date(event.ends_at),
    locationName: event.location_name,
    locationAddress: event.location_address ?? '',
    locationLatitude: event.location_latitude ?? null,
    locationLongitude: event.location_longitude ?? null,
    capacity: event.capacity === null ? '' : String(event.capacity),
    registrationRequired: event.registration_required,
    ticketUrl: event.ticket_url ?? '',
    shareWithOtherCampuses: event.share_with_other_campuses,
    alumniEvent: event.alumni_event,
    reunionYear: event.reunion_class_year === null ? '' : String(event.reunion_class_year),
    song: songFromEvent(event),
  };
}

export function validateEventForm(
  values: EventFormValues,
  options: { now?: Date; existing?: Pick<Event, 'starts_at' | 'going_count'> } = {},
): { errors: EventFormErrors; fields: EventFields | null } {
  const now = options.now ?? new Date();
  const errors: EventFormErrors = {};
  const title = values.title.trim();
  if (title.length < EVENT_LIMITS.titleMin || title.length > EVENT_LIMITS.titleMax) {
    errors.title = `Use ${EVENT_LIMITS.titleMin}-${EVENT_LIMITS.titleMax} characters.`;
  }
  const description = values.description.trim();
  if (description.length < EVENT_LIMITS.descriptionMin) {
    errors.description = 'Add a short description of what it is and where it’s happening.';
  } else if (description.length > EVENT_LIMITS.descriptionMax) {
    errors.description = `Keep it under ${EVENT_LIMITS.descriptionMax} characters.`;
  }
  if (!values.category) errors.category = 'Choose a category.';
  if (values.tags.length > EVENT_LIMITS.tagsMax) {
    errors.tags = `Pick up to ${EVENT_LIMITS.tagsMax} tags.`;
  }
  const location = values.locationName.trim();
  if (location.length < EVENT_LIMITS.locationMin || location.length > EVENT_LIMITS.locationMax) {
    errors.locationName = 'Add where it’s happening.';
  }
  const address = values.locationAddress.trim();
  if (address.length < EVENT_LIMITS.addressMin) {
    errors.locationAddress = 'Add the street address so people know where to go.';
  } else if (address.length > EVENT_LIMITS.addressMax) {
    errors.locationAddress = `Keep it under ${EVENT_LIMITS.addressMax} characters.`;
  }

  const { startsAt, endsAt } = values;
  if (!startsAt) {
    errors.startsAt = 'Choose a start time.';
  } else {
    const unchanged =
      options.existing && new Date(options.existing.starts_at).getTime() === startsAt.getTime();
    if (!unchanged && startsAt.getTime() < now.getTime()) {
      errors.startsAt = 'The start time has to be in the future.';
    }
  }
  if (!endsAt) {
    errors.endsAt = 'Choose an end time.';
  } else if (startsAt && endsAt.getTime() <= startsAt.getTime()) {
    errors.endsAt = 'The end time has to be after the start.';
  } else if (
    startsAt &&
    endsAt.getTime() - startsAt.getTime() > EVENT_LIMITS.maxLengthDays * 86400000
  ) {
    errors.endsAt = `Events can last up to ${EVENT_LIMITS.maxLengthDays} days.`;
  }

  let capacity: number | null = null;
  const rawCapacity = values.capacity.trim();
  if (rawCapacity) {
    const n = Number(rawCapacity);
    if (!/^\d+$/.test(rawCapacity) || n < 1 || n > EVENT_LIMITS.capacityMax) {
      errors.capacity = 'Use a whole number, or leave it blank for no limit.';
    } else if (options.existing && n < options.existing.going_count) {
      errors.capacity = `${options.existing.going_count} people are already going.`;
    } else {
      capacity = n;
    }
  }

  const ticketUrl = values.ticketUrl.trim();
  if (ticketUrl && !isValidTicketUrl(ticketUrl)) {
    errors.ticketUrl =
      ticketUrl.length > EVENT_LIMITS.ticketUrlMax
        ? `Keep it under ${EVENT_LIMITS.ticketUrlMax} characters.`
        : 'Use the full link, starting with https://';
  }

  let reunionClassYear: number | null = null;
  const rawReunion = values.alumniEvent ? values.reunionYear.trim() : '';
  if (rawReunion) {
    const year = Number(rawReunion);
    if (!/^\d{4}$/.test(rawReunion) || year < 1900 || year > now.getFullYear()) {
      errors.reunionYear = `Use a class year from 1900 to ${now.getFullYear()}, or leave it blank.`;
    } else {
      reunionClassYear = year;
    }
  }

  if (Object.keys(errors).length > 0 || !startsAt || !endsAt || !values.category) {
    return { errors, fields: null };
  }
  return {
    errors,
    fields: {
      title,
      description: values.description.trim(),
      category: values.category,
      tags: values.tags,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      location_name: location,
      location_address: address,
      location_latitude: values.locationLatitude ?? null,
      location_longitude: values.locationLongitude ?? null,
      capacity,
      registration_required: values.registrationRequired,
      ticket_url: ticketUrl || null,
      share_with_other_campuses: values.shareWithOtherCampuses,
      alumni_event: values.alumniEvent,
      reunion_class_year: values.alumniEvent ? reunionClassYear : null,
      ...songToColumns(values.song ?? null),
    },
  };
}
