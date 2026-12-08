// Provider-neutral chat and tool-calling types for HYPE MAN.
// Pure TypeScript: shared by the Edge Function (Deno) and the Jest tests (Node).

export type ProviderId = 'openai' | 'anthropic' | 'gemini' | 'xai';

export const PROVIDER_IDS: readonly ProviderId[] = ['openai', 'anthropic', 'gemini', 'xai'];

/** JSON Schema subset that all four providers accept for tool parameters. */
export interface JsonSchema {
  type: 'object' | 'string' | 'integer' | 'number' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number)[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema & { type: 'object' };
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      toolCalls: ToolCall[];
      /** The provider's own message, sent back unchanged (Gemini thought signatures, Anthropic blocks). */
      raw?: unknown;
    }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ChatRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  maxOutputTokens: number;
}

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'refused' | 'other';

export interface ChatResult {
  text: string | null;
  toolCalls: ToolCall[];
  finishReason: FinishReason;
  usage: { inputTokens: number | null; outputTokens: number | null };
  /** The provider's assistant message, to echo back on the next step. */
  raw: unknown;
}

export interface HttpRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface ProviderAdapter {
  id: ProviderId;
  buildRequest(request: ChatRequest, apiKey: string): HttpRequest;
  parseResponse(json: unknown): ChatResult;
  /** A short, safe description of an error response (never includes the key). */
  parseError(status: number, json: unknown): string;
}

export class ProviderError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

// Small helpers for reading untyped JSON safely.
export type Json = Record<string, unknown>;
export const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const asString = (v: unknown): string | null => (typeof v === 'string' ? v : null);
export const asNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/** Parses a tool-call arguments string; invalid JSON becomes an error the tool layer reports. */
export function parseArguments(value: unknown): Record<string, unknown> {
  if (isObject(value)) return value;
  if (typeof value === 'string') {
    if (value.trim() === '') return {};
    try {
      const parsed: unknown = JSON.parse(value);
      if (isObject(parsed)) return parsed;
    } catch {
      // fall through
    }
    return { __invalid_arguments: true };
  }
  return {};
}
