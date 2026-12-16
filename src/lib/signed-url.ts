import { supabase } from '@/lib/supabase';

// Signed URLs for private buckets, reused until shortly before they expire.
const SIGNED_URL_SECONDS = 60 * 60;
const cache = new Map<string, { url: string; expiresAt: number }>();

export async function signedUrl(bucket: string, path: string): Promise<string> {
  const key = `${bucket}/${path}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.url;
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error) throw error;
  cache.set(key, { url: data.signedUrl, expiresAt: Date.now() + SIGNED_URL_SECONDS * 1000 });
  return data.signedUrl;
}

/**
 * Image source for a signed URL with a cache key that doesn't change when the URL is re-signed
 * (spec §50 "Image optimization"). Uploaded photos are never overwritten (every upload gets a new
 * timestamped path), so the bucket path alone identifies the image and the phone's disk cache can
 * reuse it across app launches instead of downloading it again with every new token.
 */
export function cachedImageSource(url: string): { uri: string; cacheKey: string } {
  const marker = '/storage/v1/object/sign/';
  const at = url.indexOf(marker);
  if (at === -1) return { uri: url, cacheKey: url };
  const path = url.slice(at + marker.length).split('?')[0];
  return { uri: url, cacheKey: `supabase-storage/${path}` };
}
