/**
 * HYPE MAN provider adapters: request and response mapping, tested with hand-written fixtures in
 * each provider's documented format (src/__tests__/fixtures/hype-man, see its README). No live
 * provider is called; these can only be live-tested once an API key exists.
 */
import { describe, expect, it } from '@jest/globals';

import { anthropicAdapter } from '../../supabase/functions/hype-man/lib/providers/anthropic.ts';
import { geminiAdapter } from '../../supabase/functions/hype-man/lib/providers/gemini.ts';
import { ADAPTERS, readConfig } from '../../supabase/functions/hype-man/lib/providers/index.ts';
import {
  openaiAdapter,
  xaiAdapter,
} from '../../supabase/functions/hype-man/lib/providers/openai-compatible.ts';
import type { ChatMessage, ChatRequest } from '../../supabase/functions/hype-man/lib/types.ts';
import anthropicAnswer from './fixtures/hype-man/anthropic-answer.json';
import anthropicToolUse from './fixtures/hype-man/anthropic-tool-use.json';
import geminiCall from './fixtures/hype-man/gemini-function-call.json';
import geminiText from './fixtures/hype-man/gemini-text.json';
import openaiAnswer from './fixtures/hype-man/openai-answer.json';
import openaiToolCall from './fixtures/hype-man/openai-tool-call.json';
import xaiText from './fixtures/hype-man/xai-text.json';

const KEY = 'test-key-not-real-0000';
const tools: ChatRequest['tools'] = [
  {
    name: 'get_events',
    description: 'Events',
    parameters: {
      type: 'object',
      properties: { window: { type: 'string', enum: ['today', 'tonight'] } },
      required: ['window'],
    },
  },
];
const baseRequest = (messages: ChatMessage[]): ChatRequest => ({
  model: 'fixture-model',
  system: 'SYSTEM PROMPT',
  messages,
  tools,
  maxOutputTokens: 1000,
});

describe('readConfig', () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name];
  it('is not configured until provider, key and model are all set', () => {
    expect(readConfig(env({}))).toEqual({ configured: false, reason: 'missing_provider' });
    expect(readConfig(env({ HYPE_MAN_PROVIDER: 'acme' }))).toEqual({
      configured: false,
      reason: 'unknown_provider',
    });
    expect(readConfig(env({ HYPE_MAN_PROVIDER: 'openai' }))).toEqual({
      configured: false,
      reason: 'missing_key',
    });
    expect(readConfig(env({ HYPE_MAN_PROVIDER: 'openai', HYPE_MAN_API_KEY: KEY }))).toEqual({
      configured: false,
      reason: 'missing_model',
    });
  });
  it('picks the adapter named by HYPE_MAN_PROVIDER (any case)', () => {
    for (const id of ['openai', 'anthropic', 'gemini', 'xai'] as const) {
      const c = readConfig(
        env({
          HYPE_MAN_PROVIDER: ` ${id.toUpperCase()} `,
          HYPE_MAN_API_KEY: KEY,
          HYPE_MAN_MODEL: 'm',
        }),
      );
      expect(c.configured && c.adapter).toBe(ADAPTERS[id]);
    }
  });
});

const toolTurn: ChatMessage[] = [
  { role: 'user', content: "What's on tonight?" },
  {
    role: 'assistant',
    content: null,
    toolCalls: [
      { id: 'c1', name: 'get_events', arguments: { window: 'tonight' } },
      { id: 'c2', name: 'get_weather', arguments: {} },
    ],
  },
  { role: 'tool', toolCallId: 'c1', name: 'get_events', content: '{"count":0}' },
  { role: 'tool', toolCallId: 'c2', name: 'get_weather', content: '{"now":{}}' },
];

describe('OpenAI and xAI (Chat Completions)', () => {
  it('builds a Chat Completions request with function tools', () => {
    const req = openaiAdapter.buildRequest(baseRequest(toolTurn), KEY);
    expect(req.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(req.headers.Authorization).toBe(`Bearer ${KEY}`);
    const body = req.body as Record<string, any>;
    expect(body.model).toBe('fixture-model');
    expect(body.max_completion_tokens).toBe(1000);
    expect(body.messages[0]).toEqual({ role: 'system', content: 'SYSTEM PROMPT' });
    expect(body.messages[2].tool_calls[0]).toEqual({
      id: 'c1',
      type: 'function',
      function: { name: 'get_events', arguments: '{"window":"tonight"}' },
    });
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"count":0}' });
    expect(body.tools[0]).toEqual({ type: 'function', function: tools[0] });
  });

  it('sends reasoning_effort "none" only for GPT-5.x/GPT-6 models (needed for function tools)', () => {
    const body = (model: string) =>
      openaiAdapter.buildRequest({ ...baseRequest(toolTurn), model }, KEY).body as Record<
        string,
        unknown
      >;
    for (const m of ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-6.1-terra']) {
      expect(body(m).reasoning_effort).toBe('none');
    }
    for (const m of ['gpt-4.1-mini', 'gpt-4o', 'fixture-model', 'gpt-5']) {
      expect(body(m)).not.toHaveProperty('reasoning_effort');
    }
    const xai = xaiAdapter.buildRequest({ ...baseRequest(toolTurn), model: 'gpt-6-luna' }, KEY);
    expect(xai.body as Record<string, unknown>).not.toHaveProperty('reasoning_effort');
  });

  it('xAI uses the same format at api.x.ai', () => {
    const req = xaiAdapter.buildRequest(baseRequest([{ role: 'user', content: 'hi' }]), KEY);
    expect(req.url).toBe('https://api.x.ai/v1/chat/completions');
    expect(req.headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it('parses tool calls (JSON string arguments) and usage', () => {
    const r = openaiAdapter.parseResponse(openaiToolCall);
    expect(r.finishReason).toBe('tool_calls');
    expect(r.toolCalls).toEqual([
      { id: 'call_fixture_1', name: 'get_events', arguments: { window: 'tonight' } },
      { id: 'call_fixture_2', name: 'get_weather', arguments: {} },
    ]);
    expect(r.usage).toEqual({ inputTokens: 812, outputTokens: 41 });
    // The assistant message is echoed back unchanged on the next step.
    const next = openaiAdapter.buildRequest(
      baseRequest([{ role: 'assistant', content: null, toolCalls: r.toolCalls, raw: r.raw }]),
      KEY,
    );
    expect((next.body as any).messages[1].tool_calls).toBe(
      openaiToolCall.choices[0]!.message.tool_calls,
    );
  });

  it('parses the give_answer call', () => {
    const r = openaiAdapter.parseResponse(openaiAnswer);
    expect(r.toolCalls[0]!.name).toBe('give_answer');
    expect((r.toolCalls[0]!.arguments.facts as unknown[]).length).toBe(2);
  });

  it('parses plain text replies', () => {
    const r = xaiAdapter.parseResponse(xaiText);
    expect(r.text).toBe("Hey! Ask me what's happening on campus.");
    expect(r.toolCalls).toEqual([]);
    expect(r.finishReason).toBe('stop');
  });

  it('flags invalid argument JSON instead of guessing', () => {
    const r = openaiAdapter.parseResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'x', type: 'function', function: { name: 'get_events', arguments: '{bad' } },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    });
    expect(r.toolCalls[0]!.arguments).toEqual({ __invalid_arguments: true });
  });

  it('describes errors without the key', () => {
    const msg = openaiAdapter.parseError(401, {
      error: { type: 'invalid_request_error', message: `bad key ${KEY}` },
    });
    expect(msg).toBe('openai 401 invalid_request_error');
    expect(msg).not.toContain(KEY);
  });

  it('rejects responses in an unexpected shape', () => {
    expect(() => openaiAdapter.parseResponse({ nope: true })).toThrow('unexpected response');
  });
});

describe('Anthropic (Messages)', () => {
  it('builds a Messages request: system separate, tool results grouped in one user turn', () => {
    const req = anthropicAdapter.buildRequest(baseRequest(toolTurn), KEY);
    expect(req.url).toBe('https://api.anthropic.com/v1/messages');
    expect(req.headers['x-api-key']).toBe(KEY);
    expect(req.headers['anthropic-version']).toBe('2023-06-01');
    const body = req.body as Record<string, any>;
    expect(body.system).toBe('SYSTEM PROMPT');
    expect(body.max_tokens).toBe(1000);
    expect(body.tools[0]).toEqual({
      name: 'get_events',
      description: 'Events',
      input_schema: tools[0]!.parameters,
    });
    expect(body.messages).toHaveLength(3);
    expect(body.messages[1].content).toEqual([
      { type: 'tool_use', id: 'c1', name: 'get_events', input: { window: 'tonight' } },
      { type: 'tool_use', id: 'c2', name: 'get_weather', input: {} },
    ]);
    expect(body.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'c1', content: '{"count":0}' },
        { type: 'tool_result', tool_use_id: 'c2', content: '{"now":{}}' },
      ],
    });
  });

  it('parses text and tool_use blocks', () => {
    const r = anthropicAdapter.parseResponse(anthropicToolUse);
    expect(r.text).toBe("Let me check tonight's events.");
    expect(r.toolCalls.map((c) => c.id)).toEqual(['toolu_fixture_1', 'toolu_fixture_2']);
    expect(r.finishReason).toBe('tool_calls');
    expect(r.usage).toEqual({ inputTokens: 900, outputTokens: 60 });
    expect(r.raw).toBe(anthropicToolUse.content);
  });

  it('parses the give_answer tool_use', () => {
    const r = anthropicAdapter.parseResponse(anthropicAnswer);
    expect(r.toolCalls[0]).toMatchObject({ name: 'give_answer' });
  });

  it('describes errors by type only', () => {
    expect(
      anthropicAdapter.parseError(429, { type: 'error', error: { type: 'rate_limit_error' } }),
    ).toBe('anthropic 429 rate_limit_error');
  });
});

describe('Google Gemini (generateContent)', () => {
  it('builds a generateContent request with function declarations', () => {
    const req = geminiAdapter.buildRequest(baseRequest(toolTurn), KEY);
    expect(req.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent',
    );
    expect(req.headers['x-goog-api-key']).toBe(KEY);
    expect(req.url).not.toContain(KEY);
    const body = req.body as Record<string, any>;
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'SYSTEM PROMPT' }] });
    expect(body.generationConfig.maxOutputTokens).toBe(1000);
    expect(body.tools[0].functionDeclarations[0].name).toBe('get_events');
    expect(body.contents).toHaveLength(3);
    expect(body.contents[1].role).toBe('model');
    // Both responses go in one user turn after the calls.
    expect(body.contents[2]).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { id: 'c1', name: 'get_events', response: { count: 0 } } },
        { functionResponse: { id: 'c2', name: 'get_weather', response: { now: {} } } },
      ],
    });
  });

  it('parses function calls and sends the model turn back with its thought signature', () => {
    const r = geminiAdapter.parseResponse(geminiCall);
    expect(r.finishReason).toBe('tool_calls');
    expect(r.toolCalls).toEqual([
      { id: 'gemini:0:get_events', name: 'get_events', arguments: { window: 'this_weekend' } },
      { id: 'gemini:1:get_weather', name: 'get_weather', arguments: {} },
    ]);
    const next = geminiAdapter.buildRequest(
      baseRequest([
        { role: 'user', content: 'weekend?' },
        { role: 'assistant', content: null, toolCalls: r.toolCalls, raw: r.raw },
        {
          role: 'tool',
          toolCallId: r.toolCalls[0]!.id,
          name: 'get_events',
          content: '{"count":1}',
        },
      ]),
      KEY,
    );
    const contents = (next.body as any).contents;
    expect(contents[1].parts[0].thoughtSignature).toBe('FIXTURE_SIGNATURE_A');
    // Synthetic ids (Gemini sent none) are not sent back.
    expect(contents[2].parts[0]).toEqual({
      functionResponse: { name: 'get_events', response: { count: 1 } },
    });
  });

  it('parses text replies and usage', () => {
    const r = geminiAdapter.parseResponse(geminiText);
    expect(r.text).toBe('Nothing is listed on Get Active this weekend yet.');
    expect(r.usage).toEqual({ inputTokens: 750, outputTokens: 14 });
  });

  it('treats a blocked prompt as a refusal', () => {
    const r = geminiAdapter.parseResponse({ promptFeedback: { blockReason: 'SAFETY' } });
    expect(r.finishReason).toBe('refused');
  });
});
