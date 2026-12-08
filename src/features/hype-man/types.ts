// The answer format is defined once, in the Edge Function, and shared here as types only.
import type { HypeManAnswer } from '../../../supabase/functions/hype-man/lib/answer.ts';

export type {
  AnswerSource,
  HypeManAnswer,
} from '../../../supabase/functions/hype-man/lib/answer.ts';
export type { EventCard as HypeManEventCard } from '../../../supabase/functions/hype-man/lib/tools.ts';

export interface HypeManMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answer: HypeManAnswer | null;
  created_at: string;
}

export type HypeManStatus =
  | {
      kind: 'ready';
      configured: boolean;
      maxMessageChars: number;
      perDay: number;
      usedToday: number | null;
    }
  | { kind: 'not_allowed'; message: string };

export type AskResult =
  | {
      kind: 'answered';
      conversationId: string;
      message: HypeManMessage;
      remainingToday: number | null;
    }
  | { kind: 'not_configured' }
  | { kind: 'rate_limited'; message: string; retryAfterSeconds: number | null }
  | { kind: 'failed'; message: string; conversationId: string | null }
  | { kind: 'not_allowed'; message: string };
