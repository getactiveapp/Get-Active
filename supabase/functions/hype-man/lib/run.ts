// One HYPE MAN turn: the model may call read-only tools a few times, then gives its answer.
import { answerText, buildAnswer, leaksSecret, type HypeManAnswer } from './answer.ts';
import { buildSystemPrompt } from './prompt.ts';
import {
  ANSWER_TOOL,
  runTool,
  toolDefinitions,
  ToolInputError,
  type ToolContext,
} from './tools.ts';
import {
  isObject,
  ProviderError,
  type ChatMessage,
  type ChatResult,
  type ProviderAdapter,
} from './types.ts';
import type { FetchFn } from './weather.ts';

export const RUN_LIMITS = {
  steps: 5,
  toolCallsPerStep: 6,
  toolCallsTotal: 15,
  maxOutputTokens: 1000,
  providerTimeoutMs: 25_000,
  turnTimeoutMs: 50_000,
  maxRetries: 2,
  retryBaseDelayMs: 500,
  retryMaxDelayMs: 4_000,
  historyChars: 1500,
};

export interface TurnInput {
  adapter: ProviderAdapter;
  apiKey: string;
  model: string;
  fetchFn: FetchFn;
  tools: ToolContext;
  /** Earlier messages in this chat, oldest first. */
  history: { role: 'user' | 'assistant'; content: string }[];
  question: string;
  /** Strings that must never be echoed back (keys). */
  secrets: string[];
  /** Injectable sleep for deterministic retry tests; defaults to setTimeout. */
  sleepFn?: (ms: number) => Promise<void>;
  /** Injectable clock for deterministic timeout tests; defaults to Date.now. */
  nowMs?: () => number;
}

export interface TurnOutput {
  answer: HypeManAnswer;
  content: string;
  toolCalls: number;
  usage: { inputTokens: number; outputTokens: number };
  flags: string[];
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 529]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(res: Response, maxMs: number): number | null {
  const raw = res.headers?.get?.('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), maxMs);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), maxMs);
  }
  return null;
}

function backoffDelayMs(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) return retryAfterMs;
  const exp = RUN_LIMITS.retryBaseDelayMs * Math.pow(2, attempt);
  const jitter = 0.75 + Math.random() * 0.5;
  return Math.min(Math.round(exp * jitter), RUN_LIMITS.retryMaxDelayMs);
}

async function callProvider(
  input: TurnInput,
  messages: ChatMessage[],
  system: string,
  deadlineMs: number,
): Promise<ChatResult> {
  const sleep = input.sleepFn ?? defaultSleep;
  const nowMs = input.nowMs ?? Date.now;

  const req = input.adapter.buildRequest(
    {
      model: input.model,
      system,
      messages,
      tools: toolDefinitions(input.tools.viewer),
      maxOutputTokens: RUN_LIMITS.maxOutputTokens,
    },
    input.apiKey,
  );

  for (let attempt = 0; attempt <= RUN_LIMITS.maxRetries; attempt++) {
    const remainingMs = deadlineMs - nowMs();
    if (remainingMs <= 0) {
      throw new ProviderError('The AI provider timed out', 'provider_timeout');
    }
    const attemptTimeoutMs = Math.min(RUN_LIMITS.providerTimeoutMs, remainingMs);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, attemptTimeoutMs);

    let res: Response;
    try {
      res = await input.fetchFn(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      if (timedOut) {
        throw new ProviderError('The AI provider timed out', 'provider_timeout');
      }
      if (attempt < RUN_LIMITS.maxRetries) {
        const delay = backoffDelayMs(attempt, null);
        if (deadlineMs - nowMs() > delay + 500) {
          await sleep(delay);
          continue;
        }
      }
      throw new ProviderError('The AI provider could not be reached', 'provider_unreachable');
    } finally {
      clearTimeout(timer);
    }

    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (!res.ok) {
      if (RETRYABLE_STATUSES.has(res.status) && attempt < RUN_LIMITS.maxRetries) {
        const retryAfter = parseRetryAfterMs(res, RUN_LIMITS.retryMaxDelayMs);
        const delay = backoffDelayMs(attempt, retryAfter);
        if (deadlineMs - nowMs() > delay + 500) {
          await sleep(delay);
          continue;
        }
      }
      const code =
        res.status === 401 || res.status === 403
          ? 'provider_auth'
          : res.status === 429
            ? 'provider_rate_limited'
            : res.status === 404
              ? 'provider_model_not_found'
              : 'provider_error';
      throw new ProviderError(input.adapter.parseError(res.status, json), code);
    }
    return input.adapter.parseResponse(json);
  }

  throw new ProviderError('The AI provider could not be reached', 'provider_unreachable');
}

export async function runTurn(input: TurnInput): Promise<TurnOutput> {
  const nowMs = input.nowMs ?? Date.now;
  const deadlineMs = nowMs() + RUN_LIMITS.turnTimeoutMs;
  const system = buildSystemPrompt(input.tools.viewer);
  const messages: ChatMessage[] = [
    ...input.history.map((m): ChatMessage =>
      m.role === 'user'
        ? { role: 'user', content: m.content.slice(0, RUN_LIMITS.historyChars) }
        : {
            role: 'assistant',
            content: m.content.slice(0, RUN_LIMITS.historyChars),
            toolCalls: [],
          },
    ),
    { role: 'user', content: input.question },
  ];
  let toolCalls = 0;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const flags: string[] = [];

  for (let step = 0; step < RUN_LIMITS.steps; step++) {
    const result = await callProvider(input, messages, system, deadlineMs);
    usage.inputTokens += result.usage.inputTokens ?? 0;
    usage.outputTokens += result.usage.outputTokens ?? 0;

    const final = result.toolCalls.find((c) => c.name === ANSWER_TOOL);
    if (final || !result.toolCalls.length) {
      if (result.finishReason === 'refused' && !final && !result.text) {
        throw new ProviderError('The AI provider declined to answer', 'provider_refused');
      }
      const answer = buildAnswer(final ? final.arguments : null, result.text, input.tools.sources);
      if (!answer) throw new ProviderError('HYPE MAN gave an empty answer', 'empty_answer');
      const content = answerText(answer);
      if (leaksSecret(content, input.secrets)) {
        flags.push('blocked_secret_in_answer');
        throw new ProviderError('The answer was blocked by a safety check', 'blocked_output');
      }
      if (answer.unstructured) flags.push('unstructured_answer');
      return { answer, content, toolCalls, usage, flags };
    }

    messages.push({
      role: 'assistant',
      content: result.text,
      toolCalls: result.toolCalls,
      raw: result.raw,
    });
    const batch = result.toolCalls.map(async (call, index) => {
      let output: unknown;
      if (index >= RUN_LIMITS.toolCallsPerStep || toolCalls + index >= RUN_LIMITS.toolCallsTotal) {
        output = { error: 'Too many tool calls. Answer with what you have.' };
      } else {
        try {
          output = await runTool(input.tools, call);
        } catch (e) {
          output = {
            error: e instanceof ToolInputError ? e.message : 'That data is unavailable right now.',
          };
        }
      }
      return { call, output };
    });
    const done = await Promise.all(batch);
    toolCalls += Math.min(result.toolCalls.length, RUN_LIMITS.toolCallsPerStep);
    for (const { call, output } of done) {
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify(isObject(output) ? output : { result: output }),
      });
    }
  }
  throw new ProviderError('HYPE MAN needed too many steps for that question', 'too_many_steps');
}
