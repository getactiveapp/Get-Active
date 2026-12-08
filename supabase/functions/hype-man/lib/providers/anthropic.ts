// Anthropic Messages API with tool use (https://docs.anthropic.com/en/api/messages).
import {
  asArray,
  asNumber,
  asString,
  isObject,
  ProviderError,
  type ChatMessage,
  type ChatRequest,
  type ChatResult,
  type FinishReason,
  type HttpRequest,
  type ProviderAdapter,
  type ToolCall,
} from '../types.ts';

type Wire = { role: 'user' | 'assistant'; content: unknown };

function toWire(messages: ChatMessage[]): Wire[] {
  const out: Wire[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      const content = Array.isArray(m.raw)
        ? m.raw
        : [
            ...(m.content ? [{ type: 'text', text: m.content }] : []),
            ...m.toolCalls.map((c) => ({
              type: 'tool_use',
              id: c.id,
              name: c.name,
              input: c.arguments,
            })),
          ];
      out.push({ role: 'assistant', content });
    } else {
      // All results for one assistant turn go in a single user message.
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const last = out[out.length - 1];
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        (last.content as unknown[]).push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
    }
  }
  return out;
}

const FINISH: Record<string, FinishReason> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  tool_use: 'tool_calls',
  max_tokens: 'length',
  refusal: 'refused',
};

export const anthropicAdapter: ProviderAdapter = {
  id: 'anthropic',
  buildRequest(request: ChatRequest, apiKey: string): HttpRequest {
    return {
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: {
        model: request.model,
        system: request.system,
        max_tokens: request.maxOutputTokens,
        messages: toWire(request.messages),
        tools: request.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters,
        })),
        tool_choice: { type: 'auto' },
      },
    };
  },
  parseResponse(json: unknown): ChatResult {
    if (!isObject(json) || !Array.isArray(json.content)) {
      throw new ProviderError('The AI provider sent an unexpected response', 'bad_response');
    }
    const texts: string[] = [];
    const toolCalls: ToolCall[] = [];
    for (const block of asArray(json.content)) {
      if (!isObject(block)) continue;
      if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
      if (block.type === 'tool_use') {
        const name = asString(block.name);
        if (!name) continue;
        toolCalls.push({
          id: asString(block.id) ?? `toolu_${name}`,
          name,
          arguments: isObject(block.input) ? block.input : {},
        });
      }
    }
    const usage = isObject(json.usage) ? json.usage : {};
    const reason = asString(json.stop_reason) ?? '';
    return {
      text: texts.length ? texts.join('\n') : null,
      toolCalls,
      finishReason: FINISH[reason] ?? (toolCalls.length ? 'tool_calls' : 'other'),
      usage: {
        inputTokens: asNumber(usage.input_tokens),
        outputTokens: asNumber(usage.output_tokens),
      },
      raw: json.content,
    };
  },
  parseError(status: number, json: unknown): string {
    const err = isObject(json) && isObject(json.error) ? json.error : {};
    return `anthropic ${status} ${asString(err.type) ?? 'error'}`;
  },
};
