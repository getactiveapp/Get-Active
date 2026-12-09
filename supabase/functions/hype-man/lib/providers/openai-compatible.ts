// OpenAI Chat Completions API (https://platform.openai.com/docs/api-reference/chat) and the
// OpenAI-compatible xAI API (https://docs.x.ai/docs/api-reference#chat-completions).
import {
  asArray,
  asNumber,
  asString,
  isObject,
  parseArguments,
  ProviderError,
  type ChatMessage,
  type ChatRequest,
  type ChatResult,
  type FinishReason,
  type HttpRequest,
  type ProviderAdapter,
  type ProviderId,
  type ToolCall,
} from '../types.ts';

function toWire(message: ChatMessage): Record<string, unknown> {
  switch (message.role) {
    case 'user':
      return { role: 'user', content: message.content };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    case 'assistant':
      if (isObject(message.raw)) return message.raw;
      return {
        role: 'assistant',
        content: message.content,
        ...(message.toolCalls.length
          ? {
              tool_calls: message.toolCalls.map((c) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.arguments) },
              })),
            }
          : {}),
      };
  }
}

const FINISH: Record<string, FinishReason> = {
  stop: 'stop',
  tool_calls: 'tool_calls',
  length: 'length',
  content_filter: 'refused',
};

// OpenAI's GPT-5.x/GPT-6 reasoning-capable models only accept function tools on Chat
// Completions when `reasoning_effort` is "none" (otherwise HTTP 400, "Function tools with
// reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions"; see
// https://platform.openai.com/docs/models/gpt-6-luna). Older models (gpt-4.1, gpt-4o...)
// reject the parameter, so it is only sent for the model families that need it.
export function openaiNeedsReasoningNone(model: string): boolean {
  return /^gpt-(5\.\d+|6(\.\d+)?)-/.test(model);
}

function makeAdapter(
  id: ProviderId,
  baseUrl: string,
  extraBody: (model: string) => Record<string, unknown> = () => ({}),
): ProviderAdapter {
  return {
    id,
    buildRequest(request: ChatRequest, apiKey: string): HttpRequest {
      return {
        url: `${baseUrl}/chat/completions`,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: {
          model: request.model,
          messages: [{ role: 'system', content: request.system }, ...request.messages.map(toWire)],
          tools: request.tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.parameters },
          })),
          tool_choice: 'auto',
          max_completion_tokens: request.maxOutputTokens,
          ...extraBody(request.model),
        },
      };
    },
    parseResponse(json: unknown): ChatResult {
      const choice = isObject(json) ? asArray(json.choices)[0] : undefined;
      if (!isObject(choice) || !isObject(choice.message)) {
        throw new ProviderError('The AI provider sent an unexpected response', 'bad_response');
      }
      const message = choice.message;
      const toolCalls: ToolCall[] = asArray(message.tool_calls).flatMap((c) => {
        if (!isObject(c) || !isObject(c.function)) return [];
        const name = asString(c.function.name);
        if (!name) return [];
        return [
          {
            id: asString(c.id) ?? `call_${name}`,
            name,
            arguments: parseArguments(c.function.arguments),
          },
        ];
      });
      const refusal = asString(message.refusal);
      const usage = isObject(json) && isObject(json.usage) ? json.usage : {};
      const reason = asString(choice.finish_reason) ?? '';
      return {
        text: asString(message.content) ?? refusal,
        toolCalls,
        finishReason: refusal
          ? 'refused'
          : (FINISH[reason] ?? (toolCalls.length ? 'tool_calls' : 'other')),
        usage: {
          inputTokens: asNumber(usage.prompt_tokens),
          outputTokens: asNumber(usage.completion_tokens),
        },
        raw: {
          role: 'assistant',
          content: message.content ?? null,
          ...(Array.isArray(message.tool_calls) ? { tool_calls: message.tool_calls } : {}),
        },
      };
    },
    parseError(status: number, json: unknown): string {
      const err = isObject(json) && isObject(json.error) ? json.error : {};
      const type = asString(err.type) ?? asString(err.code) ?? 'error';
      return `${id} ${status} ${type}`;
    },
  };
}

export const openaiAdapter = makeAdapter('openai', 'https://api.openai.com/v1', (model) =>
  openaiNeedsReasoningNone(model) ? { reasoning_effort: 'none' } : {},
);
export const xaiAdapter = makeAdapter('xai', 'https://api.x.ai/v1');
