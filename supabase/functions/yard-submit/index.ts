// The Yard submit Edge Function (Phase 9). POST { listing_id } with the seller's session JWT.
//
// 1. public.yard_submit_listing runs as the seller (RLS + permission + restriction + rate limit
//    checks, and the database text screen). Clearly prohibited text is rejected right there.
// 2. Otherwise the listing is in "screening": the text and photos go through OpenAI moderation
//    and a meaning-based classifier (lib/moderation.ts).
// 3. public.yard_finish_screening (service role only) records the result: published, held for a
//    University Admin, or rejected with an explanation and an appeal option.
// If the checks can't run (no key, provider down), the listing is held for human review. It is
// never published without them.
import { createClient } from 'npm:@supabase/supabase-js@2';

import {
  CLASSIFIER_SYSTEM,
  combine,
  interpretModeration,
  listingText,
  needsReasoningNone,
  parseClassifier,
  readModerationConfig,
  type ClassifierVerdict,
  type ListingForReview,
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

// Error codes raised on purpose by the Yard RPCs carry a message written for members.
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
    console.error('yard-submit: Supabase env missing');
    return json(500, { error: 'Listings can’t be submitted right now. Try again soon.' });
  }

  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return json(401, { error: 'Sign in to list in The Yard.' });
  const userClient = createClient(url, anonKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: 'Sign in to list in The Yard.' });

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 2048) return json(413, { error: 'Request too large.' });
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return json(400, { error: 'Send { listing_id }.' });
  }
  const listingId = body.listing_id;
  if (typeof listingId !== 'string' || !UUID.test(listingId)) {
    return json(400, { error: 'Unknown listing.' });
  }

  // 1. Submit as the seller.
  const { data: submitted, error: submitError } = await userClient.rpc('yard_submit_listing', {
    p_listing_id: listingId,
  });
  if (submitError) {
    if (submitError.code && MEMBER_CODES.has(submitError.code)) {
      return json(400, { error: submitError.message });
    }
    console.error('yard-submit: submit failed', submitError.code, submitError.message);
    return json(500, { error: 'Listings can’t be submitted right now. Try again soon.' });
  }
  const first = submitted as { status: string; message: string | null };
  if (first.status !== 'screening') return json(200, first);

  // 2. Automated image and meaning checks.
  const service = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: row, error: rowError } = await service
    .from('yard_listings')
    .select(
      'title, description, trade_preference, service_terms, kind, exchange_type, photo_paths, yard_categories(name)',
    )
    .eq('id', listingId)
    .single();
  if (rowError || !row) {
    console.error('yard-submit: listing read failed', rowError?.message);
    return json(500, { error: 'Listings can’t be submitted right now. Try again soon.' });
  }
  const category = row.yard_categories as unknown as { name: string } | null;
  const listing: ListingForReview = {
    title: row.title,
    description: row.description,
    trade_preference: row.trade_preference,
    service_terms: row.service_terms,
    kind: row.kind,
    exchange_type: row.exchange_type,
    category_name: category?.name ?? 'Other',
  };

  const config = readModerationConfig(env);
  let moderation: ReturnType<typeof interpretModeration> | null = null;
  let classifier: ClassifierVerdict | null = null;
  let failure: string | undefined = config ? undefined : 'not_configured';

  if (config) {
    try {
      const images: string[] = [];
      for (const path of (row.photo_paths as string[]) ?? []) {
        const { data: file, error } = await service.storage.from('yard-photos').download(path);
        if (error || !file) throw new Error(`photo download failed: ${error?.message ?? path}`);
        const type = file.type || 'image/jpeg';
        images.push(`data:${type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`);
      }
      const text = listingText(listing);

      // Moderation: the text with the first photo, then each other photo.
      const inputs: unknown[][] = [
        [
          { type: 'text', text },
          ...images.slice(0, 1).map((u) => ({ type: 'image_url', image_url: { url: u } })),
        ],
        ...images.slice(1).map((u) => [{ type: 'image_url', image_url: { url: u } }]),
      ];
      const results: ModerationResult[] = [];
      for (const input of inputs) {
        const out = (await openai('/moderations', config.apiKey, {
          model: MODERATION_MODEL,
          input,
        })) as { results?: ModerationResult[] };
        if (!out.results?.length) throw new Error('moderation returned no results');
        results.push(...out.results);
      }
      moderation = interpretModeration(results);

      // Meaning-based classifier with the first photo.
      const content: unknown[] = [{ type: 'text', text: `<listing>\n${text}\n</listing>` }];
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
      console.error('yard-submit: automated check failed', failure);
    }
  }

  const ai = combine(moderation, classifier, config?.model, failure);

  // 3. Record the outcome.
  const { data: finished, error: finishError } = await service.rpc('yard_finish_screening', {
    p_listing_id: listingId,
    p_ai: ai,
  });
  if (finishError) {
    console.error('yard-submit: finish failed', finishError.message);
    return json(500, { error: 'Listings can’t be submitted right now. Try again soon.' });
  }
  return json(200, finished);
});
