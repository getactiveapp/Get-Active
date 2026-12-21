// Account deletion storage cleanup (Phase 15).
//
// Called by the database (private.request_storage_cleanup, from the auth.users BEFORE DELETE
// trigger and the pg_cron job "get-active-storage-cleanup") with the header
// x-cleanup-token = private.storage_cleanup_config.token. Deployed with verify_jwt = false.
//
// Removes every queued file through the Storage API (which deletes the bytes, unlike a SQL
// delete), then removes the queue rows. Failures stay queued and are retried by the cron job.
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (name: string) => Deno.env.get(name);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json(500, { error: 'Not configured' });

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: token, error: cfgError } = await admin.rpc('storage_cleanup_token');
  if (cfgError || !token) return json(500, { error: 'Cleanup is not configured' });
  if (!sameToken(req.headers.get('x-cleanup-token') ?? '', String(token))) {
    return json(401, { error: 'Unauthorized' });
  }

  const { data, error } = await admin.rpc('storage_cleanup_pending', { p_limit: 500 });
  const rows = (data ?? []) as { id: number; bucket_id: string; object_name: string }[];
  if (error) return json(500, { error: 'Could not read the queue' });

  const byBucket = new Map<string, { id: number; name: string }[]>();
  for (const r of rows ?? []) {
    const list = byBucket.get(r.bucket_id) ?? [];
    list.push({ id: r.id, name: r.object_name });
    byBucket.set(r.bucket_id, list);
  }

  let removed = 0;
  let failed = 0;
  for (const [bucket, items] of byBucket) {
    const { error: rmError } = await admin.storage.from(bucket).remove(items.map((i) => i.name));
    const ids = items.map((i) => i.id);
    if (rmError) {
      failed += items.length;
      await admin.rpc('storage_cleanup_failed', {
        p_ids: ids,
        p_error: String(rmError.message ?? rmError).slice(0, 200),
      });
    } else {
      // Removing a path that is already gone succeeds, so retries are safe.
      await admin.rpc('storage_cleanup_done', { p_ids: ids });
      removed += items.length;
    }
  }
  return json(200, { removed, failed });
});
