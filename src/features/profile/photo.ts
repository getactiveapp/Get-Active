import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

export const AVATAR_BUCKET = 'avatars';
/** Square edge in pixels after resizing (spec §50 image optimization). */
export const AVATAR_SIZE = 512;

export class PhotoPermissionError extends Error {}

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

/** Path inside the member's own folder; must match private.validate_avatar_path(). */
export function avatarObjectPath(profile: Pick<Profile, 'id' | 'university_id'>, now = Date.now()) {
  if (!profile.university_id) throw new Error('Your account isn’t linked to a university yet.');
  return `${profile.university_id}/${profile.id}/${now}.jpg`;
}

/** Lets the member pick (or take) a square photo. Returns null when cancelled. */
export async function pickPhoto(source: 'library' | 'camera'): Promise<string | null> {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  };
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new PhotoPermissionError(
        'Camera access is off for Get Active. Turn it on in Settings, or choose a photo from your library.',
      );
    }
  }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;
  return result.assets[0]?.uri ?? null;
}

/** Resizes to a 512 px JPEG, uploads it, points the profile at it, then removes the old photo. */
export async function uploadProfilePhoto(
  profile: Pick<Profile, 'id' | 'university_id' | 'avatar_path'>,
  localUri: string,
): Promise<string> {
  const rendered = await ImageManipulator.manipulate(localUri)
    .resize({ width: AVATAR_SIZE, height: AVATAR_SIZE })
    .renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  const body = await (await fetch(saved.uri)).arrayBuffer();

  const c = client();
  const path = avatarObjectPath(profile);
  const { error: uploadError } = await c.storage
    .from(AVATAR_BUCKET)
    .upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (uploadError) throw uploadError;

  const { error: updateError } = await c
    .from('profiles')
    .update({ avatar_path: path })
    .eq('id', profile.id);
  if (updateError) {
    // Don't leave an orphaned upload behind if the profile wasn't updated.
    await c.storage.from(AVATAR_BUCKET).remove([path]);
    throw updateError;
  }
  if (profile.avatar_path && profile.avatar_path !== path) {
    const { error: removeError } = await c.storage
      .from(AVATAR_BUCKET)
      .remove([profile.avatar_path]);
    if (removeError) throw removeError;
  }
  return path;
}

export async function removeProfilePhoto(
  profile: Pick<Profile, 'id' | 'avatar_path'>,
): Promise<void> {
  if (!profile.avatar_path) return;
  const c = client();
  const { error } = await c.from('profiles').update({ avatar_path: null }).eq('id', profile.id);
  if (error) throw error;
  const { error: removeError } = await c.storage.from(AVATAR_BUCKET).remove([profile.avatar_path]);
  if (removeError) throw removeError;
}

// Signed URLs are reused until shortly before they expire.
const SIGNED_URL_SECONDS = 60 * 60;
const cache = new Map<string, { url: string; expiresAt: number }>();

export async function avatarUrl(path: string): Promise<string> {
  const hit = cache.get(path);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.url;
  const { data, error } = await client()
    .storage.from(AVATAR_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error) throw error;
  cache.set(path, { url: data.signedUrl, expiresAt: Date.now() + SIGNED_URL_SECONDS * 1000 });
  return data.signedUrl;
}
