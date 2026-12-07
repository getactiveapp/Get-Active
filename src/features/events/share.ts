import * as Linking from 'expo-linking';
import { Share } from 'react-native';

import type { Event } from '@/types/database';

import { formatEventWhen } from './time';

/** Deep link into the app (getactive://events/<id>). Opens the event for signed-in members. */
export function eventLink(id: string): string {
  return Linking.createURL(`/events/${id}`);
}

export function shareMessage(
  event: Pick<Event, 'id' | 'title' | 'starts_at' | 'ends_at' | 'location_name'>,
  timeZone: string,
): string {
  return [
    event.title,
    formatEventWhen(event.starts_at, event.ends_at, timeZone),
    event.location_name,
    `Open in Get Active: ${eventLink(event.id)}`,
  ].join('\n');
}

/** Spec §19 "Share events": the system share sheet. Returns false if dismissed. */
export async function shareEvent(
  event: Pick<Event, 'id' | 'title' | 'starts_at' | 'ends_at' | 'location_name'>,
  timeZone: string,
): Promise<boolean> {
  const result = await Share.share({ message: shareMessage(event, timeZone), title: event.title });
  return result.action === Share.sharedAction;
}

/** Opens the location in the phone's maps app. */
export function mapsUrl(
  event: Pick<Event, 'location_name' | 'location_address'>,
  platform: 'ios' | 'android' | string,
): string {
  const q = encodeURIComponent(
    [event.location_name, event.location_address].filter(Boolean).join(', '),
  );
  return platform === 'ios' ? `https://maps.apple.com/?q=${q}` : `geo:0,0?q=${q}`;
}
