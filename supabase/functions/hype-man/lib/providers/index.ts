import { PROVIDER_IDS, type ProviderAdapter, type ProviderId } from '../types.ts';
import { anthropicAdapter } from './anthropic.ts';
import { geminiAdapter } from './gemini.ts';
import { openaiAdapter, xaiAdapter } from './openai-compatible.ts';

export const ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
  xai: xaiAdapter,
};

export type HypeManConfig =
  | {
      configured: true;
      provider: ProviderId;
      apiKey: string;
      model: string;
      adapter: ProviderAdapter;
    }
  | {
      configured: false;
      reason: 'missing_provider' | 'unknown_provider' | 'missing_key' | 'missing_model';
    };

/**
 * Reads HYPE_MAN_PROVIDER, HYPE_MAN_API_KEY and HYPE_MAN_MODEL (Edge Function secrets).
 * Anything missing means HYPE MAN is not set up; nothing is guessed or defaulted.
 */
export function readConfig(get: (name: string) => string | undefined): HypeManConfig {
  const provider = (get('HYPE_MAN_PROVIDER') ?? '').trim().toLowerCase();
  const apiKey = (get('HYPE_MAN_API_KEY') ?? '').trim();
  const model = (get('HYPE_MAN_MODEL') ?? '').trim();
  if (!provider) return { configured: false, reason: 'missing_provider' };
  if (!(PROVIDER_IDS as readonly string[]).includes(provider)) {
    return { configured: false, reason: 'unknown_provider' };
  }
  if (!apiKey) return { configured: false, reason: 'missing_key' };
  if (!model) return { configured: false, reason: 'missing_model' };
  const id = provider as ProviderId;
  return { configured: true, provider: id, apiKey, model, adapter: ADAPTERS[id] };
}
