import type { Event } from '@/types/database';

import { resolveSongLinks, songFromEvent, songToColumns } from './songs';

import {
  createEvent,
  removeEventImage,
  updateEvent,
  uploadEventImage,
  type EventFields,
} from './api';

export interface SaveEventInput {
  existing?: Event;
  owner: { userId: string; universityId: string; organizationId?: string | null };
  fields: EventFields;
  publish: boolean;
  imageUri: string | null;
  removeImage: boolean;
}

/**
 * Saves the event, then its cover image. If the event saved but the image
 * didn't, the event is returned with `imageError` so the screen can say so.
 */
export async function saveEvent(
  input: SaveEventInput,
): Promise<{ event: Event; imageError: unknown }> {
  let fields = input.fields;
  // Resolve Spotify / YouTube Music links once, when the song is new or changed.
  if (
    fields.song_track_id != null &&
    fields.song_track_id !== (input.existing?.song_track_id ?? null)
  ) {
    const song = songFromEvent(fields);
    if (song) fields = { ...fields, ...songToColumns(await resolveSongLinks(song)) };
  }
  let event: Event;
  if (input.existing) {
    const publishing = input.publish && input.existing.status === 'draft';
    event = await updateEvent(input.existing.id, {
      ...fields,
      ...(publishing ? { status: 'published' as const } : {}),
    });
  } else {
    event = await createEvent(fields, input.owner, input.publish);
  }

  try {
    if (input.imageUri) {
      const path = await uploadEventImage(event, input.imageUri);
      event = { ...event, image_path: path };
    } else if (input.removeImage && event.image_path) {
      await removeEventImage(event);
      event = { ...event, image_path: null };
    }
  } catch (imageError) {
    return { event, imageError };
  }
  return { event, imageError: null };
}
