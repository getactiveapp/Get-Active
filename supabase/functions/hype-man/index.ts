// HYPE MAN Edge Function (Phase 8). POST { action: 'status' } or
// { action: 'ask', message, conversation_id? } with the member's Supabase session JWT.
//
// * The JWT is verified with Supabase Auth; every read uses a client carrying that JWT, so row
//   level security applies. The service role is used for one thing only: storing HYPE MAN's
//   reply (hype_man_finish_turn), which members can't write themselves.
// * The AI provider is chosen with secrets HYPE_MAN_PROVIDER, HYPE_MAN_API_KEY, HYPE_MAN_MODEL.
//   Without them HYPE MAN reports that it isn't set up; it never makes up an answer.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { readConfig } from './lib/providers/index.ts';
import { RUN_LIMITS, runTurn } from './lib/run.ts';
import type { Db, SourceRecord, Viewer } from './lib/tools.ts';
import { ProviderError } from './lib/types.ts';

const MAX_BODY_BYTES = 8 * 1024;
const MAX_MESSAGE_CHARS = 500;
const HISTORY_MESSAGES = 12;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function anonKey(): string {
  return env('SUPABASE_ANON_KEY') ?? env('SUPABASE_PUBLISHABLE_KEY') ?? '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });

  const url = env('SUPABASE_URL');
  if (!url || !anonKey()) {
    console.error('hype-man: SUPABASE_URL or anon key missing');
    return json(500, { error: 'HYPE MAN is unavailable right now.' });
  }

  // --- Authentication -------------------------------------------------------------------
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return json(401, { error: 'Sign in to use HYPE MAN.' });
  const userClient = createClient(url, anonKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: 'Sign in to use HYPE MAN.' });

  // --- Body -------------------------------------------------------------------------------
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: 'That request is too large.' });
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw || '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return json(400, { error: 'Send JSON.' });
  }

  const db: Db = {
    async rpc(fn, args) {
      const { data, error } = await userClient.rpc(fn, args ?? {});
      if (error) console.error(`hype-man: ${fn} failed`, error.code, error.message);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
  };

  const config = readConfig(env);

  // --- Who is asking (also checks hypeman.use in the database) -------------------------
  const viewerRes = await db.rpc('hype_man_viewer');
  if (viewerRes.error) {
    if (viewerRes.error.code === '42501') {
      return json(403, {
        status: 'not_allowed',
        error: "HYPE MAN isn't available for your account yet.",
      });
    }
    return json(500, { error: 'HYPE MAN is unavailable right now.' });
  }
  const viewer = viewerRes.data as Viewer;

  const action = body.action;
  if (action === 'status') {
    const { count } = await userClient
      .from('hype_man_requests')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userData.user.id)
      .neq('status', 'failed')
      .gt('created_at', new Date(Date.now() - 86400000).toISOString());
    return json(200, {
      status: 'ok',
      configured: config.configured,
      limits: { max_message_chars: MAX_MESSAGE_CHARS, per_day: 60, per_minute: 6 },
      used_today: count ?? null,
    });
  }
  if (action !== 'ask') return json(400, { error: 'Unknown action.' });

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) return json(400, { error: 'Type a question for HYPE MAN.' });
  if (message.length > MAX_MESSAGE_CHARS) {
    return json(400, { error: `Questions can be up to ${MAX_MESSAGE_CHARS} characters.` });
  }
  const conversationId = body.conversation_id;
  if (
    conversationId !== undefined &&
    conversationId !== null &&
    (typeof conversationId !== 'string' || !UUID.test(conversationId))
  ) {
    return json(400, { error: 'Unknown conversation.' });
  }

  if (!config.configured) {
    // Nothing is stored and nothing is generated.
    return json(200, { status: 'not_configured' });
  }

  // History (own messages only, through RLS) before this question is stored.
  let history: { role: 'user' | 'assistant'; content: string }[] = [];
  if (conversationId) {
    const { data, error } = await userClient
      .from('hype_man_messages')
      .select('role, content, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(HISTORY_MESSAGES);
    if (error) return json(500, { error: 'HYPE MAN is unavailable right now.' });
    history = (data ?? [])
      .reverse()
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content as string }));
  }

  const begin = await db.rpc('hype_man_begin_turn', {
    p_conversation_id: conversationId ?? null,
    p_message: message,
  });
  if (begin.error) {
    if (begin.error.code === 'P0002')
      return json(404, { error: "That HYPE MAN chat wasn't found." });
    if (begin.error.code === '22023') return json(400, { error: begin.error.message });
    if (begin.error.code === '42501')
      return json(403, { status: 'not_allowed', error: begin.error.message });
    return json(500, { error: 'HYPE MAN is unavailable right now.' });
  }
  const turn = begin.data as {
    status: 'ok' | 'rate_limited';
    request_id?: string;
    conversation_id?: string;
    remaining_today?: number;
    scope?: 'minute' | 'day';
    retry_after_seconds?: number;
  };
  if (turn.status === 'rate_limited') {
    return json(429, {
      status: 'rate_limited',
      scope: turn.scope,
      retry_after_seconds: turn.retry_after_seconds,
      error:
        turn.scope === 'day'
          ? "You've reached today's HYPE MAN limit. Try again tomorrow."
          : "You're asking fast. Give HYPE MAN a minute.",
    });
  }

  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const service = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const sources = new Map<string, SourceRecord>();

  try {
    const out = await runTurn({
      adapter: config.adapter,
      apiKey: config.apiKey,
      model: config.model,
      fetchFn: fetch,
      tools: {
        db,
        viewer,
        fetchFn: fetch,
        now: () => new Date(),
        openMeteoKey: env('OPEN_METEO_API_KEY'),
        sources,
      },
      history,
      question: message,
      secrets: [config.apiKey, serviceKey, anonKey()].filter(Boolean),
    });
    const { data: saved, error: saveError } = await service.rpc('hype_man_finish_turn', {
      p_request_id: turn.request_id,
      p_status: 'answered',
      p_content: out.content,
      p_answer: out.answer,
      p_provider: config.provider,
      p_model: config.model,
      p_tool_calls: out.toolCalls,
      p_input_tokens: out.usage.inputTokens,
      p_output_tokens: out.usage.outputTokens,
      p_error_code: out.flags.length ? out.flags.join(',') : null,
    });
    if (saveError) {
      console.error('hype-man: finish_turn failed', saveError.code, saveError.message);
      return json(500, { error: "HYPE MAN answered but the reply couldn't be saved. Try again." });
    }
    const savedRow = saved as { message_id: string; created_at: string };
    return json(200, {
      status: 'answered',
      conversation_id: turn.conversation_id,
      remaining_today: turn.remaining_today,
      message: {
        id: savedRow.message_id,
        role: 'assistant',
        content: out.content,
        answer: out.answer,
        created_at: savedRow.created_at,
      },
    });
  } catch (e) {
    const code = e instanceof ProviderError ? e.code : 'internal_error';
    console.error('hype-man: turn failed', code, e instanceof Error ? e.message : String(e));
    await service.rpc('hype_man_finish_turn', {
      p_request_id: turn.request_id,
      p_status: 'failed',
      p_provider: config.provider,
      p_model: config.model,
      p_error_code: code,
    });
    return json(502, {
      status: 'failed',
      code,
      conversation_id: turn.conversation_id,
      error:
        code === 'blocked_output'
          ? "HYPE MAN can't share that."
          : "HYPE MAN couldn't answer right now. Your question didn't count toward today's limit. Try again in a moment.",
    });
  }
});

// Referenced so the limits stay documented next to the handler.
void RUN_LIMITS;
