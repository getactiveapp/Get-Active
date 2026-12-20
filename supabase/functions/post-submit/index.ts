// Post safety check Edge Function (Phase 15). POST { post_id } with the author's session JWT.
// Mirrors The Yard's yard-submit:
// 1. public.post_submit_screening runs as the author (author check + the database banned-term
//    screen). Clearly prohibited text is rejected right there.
// 2. Otherwise the post is in "screening" (hidden from other members): the text and the attached
//    photo go through OpenAI moderation and a meaning-based classifier (lib/moderation.ts).
// 3. public.post_finish_screening (service role only) records the result: published, held for a
//    University Admin, or rejected with a plain-language explanation.
// If the checks can't run (no key, provider down, photo can't be read), the post is held for human
// review. It is never published without them.
import { createClient } from 'npm:@supabase/supabase-js@2';

import {
  CLASSIFIER_SYSTEM,
  combine,
  interpretModeration,
  needsReasoningNone,
  parseClassifier,
  readModerationConfig,
  type ClassifierVerdict,
  type ModerationResult,
} from './lib/moderation.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPENAI = 'https://api.openai.com/v1';
const MODERATION_MODEL = 'omni-moderation-latest';
const TIMEOUT_MS = 25_000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const env = (name: string) => Deno.env.get(name);
const anonKey = () => env('SUPABASE_ANON_KEY') ?? env('SUPABASE_PUBLISHABLE_KEY') ?? '';

// Error codes raised on purpose by the post RPCs carry a message written for members.
const MEMBER_CODES = new Set(['P0002', '42501', '23514', '54000', '22023', '23505']);

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function openai(path: string, apiKey: string, payload: unknown): Promise<unknown> {
  const res = await fetch(`${OPENAI}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenAI ${path} HTTP ${res.status} ${text.slice(0, 120)}`);
  }
  return res.json();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });

  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anonKey() || !serviceKey) {
    console.error('post-submit: Supabase env missing');
    return json(500, { error: 'Posts can’t be checked right now. Try again soon.' });
  }

  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return json(401, { error: 'Sign in to post.' });
  const userClient = createClient(url, anonKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: 'Sign in to post.' });

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 2048) return json(413, { error: 'Request too large.' });
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return json(400, { error: 'Send { post_id }.' });
  }
  const postId = body.post_id;
  if (typeof postId !== 'string' || !UUID.test(postId)) {
    return json(400, { error: 'Unknown post.' });
  }

  // 1. Submit as the author (database text screen).
  const { data: submitted, error: submitError } = await userClient.rpc('post_submit_screening', {
    p_post_id: postId,
  });
  if (submitError) {
    if (submitError.code && MEMBER_CODES.has(submitError.code)) {
      return json(400, { error: submitError.message });
    }
    console.error('post-submit: submit failed', submitError.code, submitError.message);
    return json(500, { error: 'Posts can’t be checked right now. Try again soon.' });
  }
  const first = submitted as { status: string; message: string | null };
  if (first.status !== 'screening') return json(200, first);

  // 2. Automated image and meaning checks.
  const service = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: row, error: rowError } = await service
    .from('posts')
    .select('body, image_path')
    .eq('id', postId)
    .single();

  const config = readModerationConfig(env);
  let moderation: ReturnType<typeof interpretModeration> | null = null;
  let classifier: ClassifierVerdict | null = null;
  let failure: string | undefined = config ? undefined : 'not_configured';

  if (rowError || !row) {
    failure = `post read failed: ${rowError?.message ?? 'missing'}`;
    console.error('post-submit: post read failed', rowError?.message);
  } else if (config) {
    try {
      const images: string[] = [];
      if (row.image_path) {
        const { data: file, error } = await service.storage
          .from('post-images')
          .download(row.image_path as string);
        if (error || !file)
          throw new Error(`photo download failed: ${error?.message ?? row.image_path}`);
        const type = file.type || 'image/jpeg';
        images.push(`data:${type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`);
      }
      const text = `Post: ${row.body as string}`;

      // Moderation: the text with the photo.
      const out = (await openai('/moderations', config.apiKey, {
        model: MODERATION_MODEL,
        input: [
          { type: 'text', text },
          ...images.map((u) => ({ type: 'image_url', image_url: { url: u } })),
        ],
      })) as { results?: ModerationResult[] };
      if (!out.results?.length) throw new Error('moderation returned no results');
      moderation = interpretModeration(out.results);

      // Meaning-based classifier with the photo.
      const content: unknown[] = [{ type: 'text', text: `<post>\n${text}\n</post>` }];
      if (images[0])
        content.push({ type: 'image_url', image_url: { url: images[0], detail: 'low' } });
      const chat = (await openai('/chat/completions', config.apiKey, {
        model: config.model,
        messages: [
          { role: 'system', content: CLASSIFIER_SYSTEM },
          { role: 'user', content },
        ],
        response_format: { type: 'json_object' },
        max_completion_tokens: 300,
        ...(needsReasoningNone(config.model) ? { reasoning_effort: 'none' } : {}),
      })) as { choices?: { message?: { content?: string | null } }[] };
      classifier = parseClassifier(chat.choices?.[0]?.message?.content ?? '');
      if (!classifier) failure = 'classifier_unreadable';
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
      console.error('post-submit: automated check failed', failure);
    }
  }

  const ai = combine(moderation, classifier, config?.model, failure);

  // 3. Record the outcome. If this fails the post stays in "screening": hidden from others.
  const { data: finished, error: finishError } = await service.rpc('post_finish_screening', {
    p_post_id: postId,
    p_ai: ai,
  });
  if (finishError) {
    console.error('post-submit: finish failed', finishError.message);
    return json(500, { error: 'Posts can’t be checked right now. Try again soon.' });
  }
  return json(200, finished);
});
