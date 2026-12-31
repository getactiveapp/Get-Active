// Turns the model's give_answer call into the stored, displayable answer. Facts are only "verified"
// when every cited ref came from a tool result this turn; anything else is shown as an AI suggestion.
import type { EventCard, SourceRecord, SourceType } from './tools.ts';
import { asArray, asString, isObject } from './types.ts';

export interface AnswerSource {
  ref: string;
  type: SourceType;
  label: string;
}

export interface HypeManAnswer {
  version: 1;
  facts: { text: string; sources: AnswerSource[] }[];
  suggestions: string[];
  events: EventCard[];
  /** True when the model replied in plain text instead of a structured answer. */
  unstructured: boolean;
  /** True when items were dropped to fit the length limits. */
  trimmed: boolean;
  /**
   * Set on HYPE MAN's fixed safety answers (never AI-written): crisis resources for self-harm,
   * or a refusal for unsafe requests. The app shows these as a safety card, not an AI suggestion.
   */
  safety?: 'crisis' | 'refused';
}

export const LIMITS = {
  facts: 6,
  suggestions: 4,
  events: 3,
  itemChars: 300,
  plainChars: 1200,
  totalChars: 4000,
};

const clean = (v: unknown, max: number): string | null => {
  const s = asString(v);
  if (s === null) return null;
  const t = s.replace(/[ \t]+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Values that must never appear in an answer. */
export function leaksSecret(text: string, secrets: string[]): boolean {
  if (secrets.some((s) => s.length >= 8 && text.includes(s))) return true;
  return (
    /sb_secret_[A-Za-z0-9_-]{8,}/.test(text) ||
    /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(text) ||
    /\b(sk|xai|sk-ant)-[A-Za-z0-9_-]{16,}/.test(text) ||
    /AIza[0-9A-Za-z_-]{30,}/.test(text)
  );
}

export function buildAnswer(
  args: Record<string, unknown> | null,
  plainText: string | null,
  sources: Map<string, SourceRecord>,
): HypeManAnswer | null {
  let trimmed = false;
  if (!args) {
    const text = clean(plainText, LIMITS.plainChars);
    if (!text) return null;
    return {
      version: 1,
      facts: [],
      suggestions: [text],
      events: [],
      unstructured: true,
      trimmed: false,
    };
  }

  const facts: HypeManAnswer['facts'] = [];
  const suggestions: string[] = [];
  const cited: string[] = [];
  const rawFacts = asArray(args.facts);
  for (const f of rawFacts) {
    const text = isObject(f) ? clean(f.text, LIMITS.itemChars) : clean(f, LIMITS.itemChars);
    if (!text) continue;
    const refs = isObject(f) ? asArray(f.source_refs).map((r) => asString(r) ?? '') : [];
    const known = refs.filter((r) => sources.has(r));
    if (known.length && known.length === refs.length) {
      if (facts.length >= LIMITS.facts) {
        trimmed = true;
        continue;
      }
      facts.push({
        text,
        sources: [...new Set(known)].map((r) => {
          const s = sources.get(r)!;
          return { ref: s.ref, type: s.type, label: s.label };
        }),
      });
      cited.push(...known);
    } else {
      // F-14: Drop ungrounded facts rather than surfacing unverified claims as suggestions.
      trimmed = true;
    }
  }
  for (const s of asArray(args.suggestions)) {
    // F-19: Strip arbitrary external URLs from AI suggestions to neutralize link-injection attacks.
    const raw = clean(s, LIMITS.itemChars);
    const text = raw ? raw.replace(/https?:\/\/\S+/gi, '[link removed]').trim() : null;
    if (text) suggestions.push(text);
  }
  if (suggestions.length > LIMITS.suggestions) {
    suggestions.length = LIMITS.suggestions;
    trimmed = true;
  }

  const events: EventCard[] = [];
  const wanted = [...asArray(args.event_refs).map((r) => asString(r) ?? ''), ...cited];
  for (const ref of wanted) {
    const card = sources.get(ref)?.event;
    if (!card || events.some((e) => e.ref === card.ref)) continue;
    if (events.length >= LIMITS.events) break;
    events.push(card);
  }

  if (!facts.length && !suggestions.length) return null;
  return { version: 1, facts, suggestions, events, unstructured: false, trimmed };
}

/** Plain-text version stored as the message content (and used as chat history). */
export function answerText(answer: HypeManAnswer): string {
  const lines = [...answer.facts.map((f) => f.text), ...answer.suggestions];
  const text = lines.join('\n');
  return text.length > LIMITS.totalChars ? `${text.slice(0, LIMITS.totalChars - 1)}…` : text;
}
