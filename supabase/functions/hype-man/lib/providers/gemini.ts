// Google Gemini API generateContent with function calling
// (https://ai.google.dev/gemini-api/docs/function-calling). Model turns are sent back exactly as
// received so Gemini 3 thought signatures are preserved
// (https://ai.google.dev/gemini-api/docs/thought-signatures).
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
  type JsonSchema,
  type ProviderAdapter,
  type ToolCall,
} from '../types.ts';

type Content = { role: 'user' | 'model'; parts: unknown[] };

function toWire(messages: ChatMessage[]): Content[] {
  const out: Content[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', parts: [{ text: m.content }] });
    } else if (m.role === 'assistant') {
      if (isObject(m.raw) && Array.isArray(m.raw.parts)) {
        out.push({ role: 'model', parts: m.raw.parts });
      } else {
        out.push({
          role: 'model',
          parts: [
            ...(m.content ? [{ text: m.content }] : []),
            ...m.toolCalls.map((c) => ({ functionCall: { name: c.name, args: c.arguments } })),
          ],
        });
      }
    } else {
      let response: unknown;
      try {
        response = JSON.parse(m.content);
      } catch {
        response = { result: m.content };
      }
      const part = {
        functionResponse: {
          ...(m.toolCallId.startsWith('gemini:') ? {} : { id: m.toolCallId }),
          name: m.name,
          response: isObject(response) ? response : { result: response },
        },
      };
      // All responses to one model turn go in a single user turn, after the calls.
      const last = out[out.length - 1];
      if (
        last &&
        last.role === 'user' &&
        last.parts.every((p) => isObject(p) && 'functionResponse' in p)
      ) {
        last.parts.push(part);
      } else {
        out.push({ role: 'user', parts: [part] });
      }
    }
  }
  return out;
}

/** Gemini takes an OpenAPI-style schema subset; ours already fits, so it is passed through. */
const toGeminiSchema = (schema: JsonSchema): JsonSchema => schema;

const FINISH: Record<string, FinishReason> = {
  STOP: 'stop',
  MAX_TOKENS: 'length',
  SAFETY: 'refused',
  RECITATION: 'refused',
  PROHIBITED_CONTENT: 'refused',
  BLOCKLIST: 'refused',
  SPII: 'refused',
};

export const geminiAdapter: ProviderAdapter = {
  id: 'gemini',
  buildRequest(request: ChatRequest, apiKey: string): HttpRequest {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:generateContent`,
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: toWire(request.messages),
        tools: [
          {
            functionDeclarations: request.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: toGeminiSchema(t.parameters),
            })),
          },
        ],
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        generationConfig: { maxOutputTokens: request.maxOutputTokens },
      },
    };
  },
  parseResponse(json: unknown): ChatResult {
    if (!isObject(json)) {
      throw new ProviderError('The AI provider sent an unexpected response', 'bad_response');
    }
    const usage = isObject(json.usageMetadata) ? json.usageMetadata : {};
    const usageOut = {
      inputTokens: asNumber(usage.promptTokenCount),
      outputTokens: asNumber(usage.candidatesTokenCount),
    };
    const candidate = asArray(json.candidates)[0];
    if (!isObject(candidate)) {
      // Prompt blocked before generation.
      if (isObject(json.promptFeedback) && json.promptFeedback.blockReason) {
        return { text: null, toolCalls: [], finishReason: 'refused', usage: usageOut, raw: null };
      }
      throw new ProviderError('The AI provider sent an unexpected response', 'bad_response');
    }
    const content = isObject(candidate.content) ? candidate.content : { role: 'model', parts: [] };
    const texts: string[] = [];
    const toolCalls: ToolCall[] = [];
    asArray(content.parts).forEach((part, index) => {
      if (!isObject(part)) return;
      if (typeof part.text === 'string' && part.thought !== true) texts.push(part.text);
      if (isObject(part.functionCall)) {
        const name = asString(part.functionCall.name);
        if (!name) return;
        toolCalls.push({
          id: asString(part.functionCall.id) ?? `gemini:${index}:${name}`,
          name,
          arguments: isObject(part.functionCall.args) ? part.functionCall.args : {},
        });
      }
    });
    const reason = asString(candidate.finishReason) ?? '';
    return {
      text: texts.length ? texts.join('') : null,
      toolCalls,
      finishReason: toolCalls.length ? 'tool_calls' : (FINISH[reason] ?? 'other'),
      usage: usageOut,
      raw: { role: 'model', parts: asArray(content.parts) },
    };
  },
  parseError(status: number, json: unknown): string {
    const err = isObject(json) && isObject(json.error) ? json.error : {};
    return `gemini ${status} ${asString(err.status) ?? 'error'}`;
  },
};
