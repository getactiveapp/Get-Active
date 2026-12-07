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
