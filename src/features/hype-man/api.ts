import { supabase } from '@/lib/supabase';

import type { AskResult, HypeManMessage, HypeManStatus } from './types';

export const HYPE_MAN_FUNCTION = 'hype-man';
export const MAX_MESSAGE_CHARS = 500;

type Body = Record<string, unknown>;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

/** Calls the hype-man Edge Function and returns its JSON body and HTTP status. */
async function invoke(payload: Body): Promise<{ status: number; body: Body }> {
  const { data, error } = await client().functions.invoke(HYPE_MAN_FUNCTION, { body: payload });
  if (!error) return { status: 200, body: (data ?? {}) as Body };
  // Non-2xx responses carry the function's own JSON in error.context (a Response).
  const context = (error as { context?: unknown }).context;
  if (context && typeof (context as Response).json === 'function') {
    const res = context as Response;
    let body: Body = {};
    try {
      body = (await res.json()) as Body;
    } catch {
      body = {};
    }
    return { status: res.status, body };
  }
  throw error;
}

const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);

export async function getHypeManStatus(): Promise<HypeManStatus> {
  const { status, body } = await invoke({ action: 'status' });
  if (status === 403) {
    return {
      kind: 'not_allowed',
      message: text(body.error, "HYPE MAN isn't available for your account yet."),
    };
  }
  if (status !== 200) throw new Error(text(body.error, `HYPE MAN status failed (${status})`));
  const limits = (body.limits ?? {}) as Body;
  return {
    kind: 'ready',
    configured: body.configured === true,
    maxMessageChars:
      typeof limits.max_message_chars === 'number' ? limits.max_message_chars : MAX_MESSAGE_CHARS,
    perDay: typeof limits.per_day === 'number' ? limits.per_day : 60,
    usedToday: typeof body.used_today === 'number' ? body.used_today : null,
  };
}

export async function askHypeMan(
  message: string,
  conversationId: string | null,
): Promise<AskResult> {
  const { status, body } = await invoke({
    action: 'ask',
    message,
    ...(conversationId ? { conversation_id: conversationId } : {}),
  });
  if (status === 200 && body.status === 'not_configured') return { kind: 'not_configured' };
  if (status === 200 && body.status === 'answered') {
    return {
      kind: 'answered',
      conversationId: String(body.conversation_id),
      message: body.message as HypeManMessage,
      remainingToday: typeof body.remaining_today === 'number' ? body.remaining_today : null,
    };
  }
  if (status === 429) {
    return {
      kind: 'rate_limited',
      message: text(body.error, 'HYPE MAN needs a break. Try again soon.'),
      retryAfterSeconds:
        typeof body.retry_after_seconds === 'number' ? body.retry_after_seconds : null,
    };
  }
  if (status === 403) {
    return {
      kind: 'not_allowed',
      message: text(body.error, "HYPE MAN isn't available for your account yet."),
    };
  }
  return {
    kind: 'failed',
    message: text(body.error, "HYPE MAN couldn't answer right now. Try again in a moment."),
    conversationId: typeof body.conversation_id === 'string' ? body.conversation_id : null,
  };
}

/** The member's most recent chat (RLS: only their own). */
export async function loadLatestConversation(): Promise<{
  id: string;
  messages: HypeManMessage[];
} | null> {
  const { data, error } = await client()
    .from('hype_man_conversations')
    .select('id')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { id: data.id, messages: await loadMessages(data.id) };
}

export async function loadMessages(conversationId: string): Promise<HypeManMessage[]> {
  const { data, error } = await client()
    .from('hype_man_messages')
    .select('id, role, content, answer, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as unknown as HypeManMessage[];
}

export async function deleteConversation(conversationId: string): Promise<void> {
  const { error } = await client().from('hype_man_conversations').delete().eq('id', conversationId);
  if (error) throw error;
}

/** Deletes every HYPE MAN chat of the signed-in member. */
export async function deleteAllConversations(userId: string): Promise<void> {
  const { error } = await client().from('hype_man_conversations').delete().eq('user_id', userId);
  if (error) throw error;
}
