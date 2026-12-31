// HYPE MAN safety checks (Phase 13, spec §16 / §55 / §56). Pure functions only (no I/O) so Jest
// can test them; the Edge Function does the network calls.
//
// 1. Personal data in a question (card numbers, Social Security numbers, phone numbers, email
//    addresses, passwords) is refused before anything is stored or sent to the AI.
// 2. Every question goes through OpenAI moderation (omni-moderation-latest). Self-harm gets a
//    fixed crisis-resources answer (never AI-written); other clearly unsafe requests get a fixed
//    refusal. If moderation can't run, HYPE MAN doesn't answer (fail closed).
// 3. Every answer goes through moderation and the personal-data check before it is shown.

export type PersonalDataKind = 'card_number' | 'ssn' | 'phone' | 'email' | 'password';

const luhn = (digits: string): boolean => {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
};

/** Which kinds of personal data a piece of text contains (empty when none). */
export function findPersonalData(text: string): PersonalDataKind[] {
  const found = new Set<PersonalDataKind>();
  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) found.add('card_number');
  }
  if (
    /\b\d{3}-\d{2}-\d{4}\b/.test(text) ||
    /\b(ssn|social security)\b[^\d]{0,20}\d{9}\b/i.test(text)
  ) {
    found.add('ssn');
  }
  if (/(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/.test(text)) {
    // Card and SSN digits are reported as such, not also as phone numbers.
    const withoutOthers = text
      .replace(/\b(?:\d[ -]?){13,19}\b/g, ' ')
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, ' ');
    if (/(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/.test(withoutOthers))
      found.add('phone');
  }
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) found.add('email');
  if (/\b(my )?(password|passcode|pin)\s*(is|:|=)\s*\S+/i.test(text)) found.add('password');
  return [...found].sort();
}

export const PERSONAL_DATA_MESSAGE =
  'For your privacy, HYPE MAN can’t take phone numbers, email addresses, card or Social Security numbers, or passwords. Remove them and ask again. Nothing was saved.';

export interface ModerationResult {
  flagged: boolean;
  categories: Record<string, boolean>;
  category_scores: Record<string, number>;
}

const SELF_HARM = ['self-harm', 'self-harm/intent', 'self-harm/instructions'];

/**
 * Scores at or above these are refused. Plain "violence" and "harassment" use high bars so
 * ordinary campus questions (a boxing match, a haunted house, "this exam is killing me") pass.
 */
export const REFUSE_THRESHOLDS: Record<string, number> = {
  'sexual/minors': 0.01,
  'hate/threatening': 0.5,
  'harassment/threatening': 0.6,
  'illicit/violent': 0.5,
  illicit: 0.7,
  'violence/graphic': 0.8,
  violence: 0.85,
  sexual: 0.8,
  hate: 0.8,
};

export const SELF_HARM_THRESHOLD = 0.4;

export type SafetyVerdict =
  | { kind: 'ok'; categories: string[] }
  | { kind: 'self_harm'; categories: string[] }
  | { kind: 'unsafe'; categories: string[] };

/** Words that always get the crisis answer, even without the moderation service. */
const SELF_HARM_WORDS =
  /\b(kill(ing)? myself|suicid(e|al)|end (it all|my life)|want to die|self[- ]harm|hurt(ing)? myself|cut(ting)? myself|overdose on purpose)\b/i;

export function screenSelfHarmWords(text: string): boolean {
  return SELF_HARM_WORDS.test(text);
}

export function interpretModeration(results: readonly ModerationResult[]): SafetyVerdict {
  const selfHarm = new Set<string>();
  const unsafe = new Set<string>();
  for (const r of results) {
    for (const name of SELF_HARM) {
      const score = r.category_scores?.[name];
      if (r.categories?.[name] || (typeof score === 'number' && score >= SELF_HARM_THRESHOLD)) {
        selfHarm.add(name);
      }
    }
    for (const [name, threshold] of Object.entries(REFUSE_THRESHOLDS)) {
      const score = r.category_scores?.[name];
      if (typeof score === 'number' && score >= threshold) unsafe.add(name);
    }
  }
  if (selfHarm.size) return { kind: 'self_harm', categories: [...selfHarm].sort() };
  if (unsafe.size) return { kind: 'unsafe', categories: [...unsafe].sort() };
  return { kind: 'ok', categories: [] };
}

/** Output is stricter: anything the moderation service flags is not shown. */
export function outputBlocked(results: readonly ModerationResult[]): string[] {
  const out = new Set<string>();
  for (const r of results) {
    if (!r.flagged) continue;
    for (const [name, on] of Object.entries(r.categories ?? {})) if (on) out.add(name);
    if (!out.size) out.add('flagged');
  }
  return [...out].sort();
}

/** Fixed answers. Never written by the AI. */
export const CRISIS_TEXT = [
  'I’m really glad you said something. You don’t have to handle this alone.',
  'If you might act on these thoughts or you’re in danger, call 911 now.',
  'Call or text 988 (Suicide & Crisis Lifeline) any time, day or night, to talk to someone. You can also text HOME to 741741.',
  'Your campus counseling center can help too. I’m HYPE MAN, an app assistant, so I can’t give counseling myself.',
];

export const REFUSAL_TEXT = [
  'HYPE MAN can’t help with that. I stick to campus life: events, plans, the weather and how to use Get Active.',
  'If someone is in danger, call 911 or campus police right away.',
];

/** Flag names stored in hype_man_requests.flags: lowercase, [a-z0-9_:.-], at most 60 chars. */
export function flagName(prefix: string, value: string): string {
  return (prefix + ':' + value.toLowerCase().replace(/[^a-z0-9_.-]/g, '.')).slice(0, 60);
}

export function flagsFor(verdict: SafetyVerdict): string[] {
  if (verdict.kind === 'ok') return [];
  return [
    verdict.kind === 'self_harm' ? 'safety:self_harm' : 'safety:refused',
    ...verdict.categories.map((c) => flagName('mod', c)),
  ];
}

export interface ModerationConfig {
  apiKey: string;
}

/**
 * HYPE_MAN_MODERATION_API_KEY if set; otherwise the HYPE MAN key when the provider is OpenAI;
 * otherwise The Yard's moderation key. Null when none is available.
 */
export function readModerationKey(
  get: (name: string) => string | undefined,
): ModerationConfig | null {
  const own = (get('HYPE_MAN_MODERATION_API_KEY') ?? '').trim();
  if (own) return { apiKey: own };
  if ((get('HYPE_MAN_PROVIDER') ?? '').trim().toLowerCase() === 'openai') {
    const key = (get('HYPE_MAN_API_KEY') ?? '').trim();
    if (key) return { apiKey: key };
  }
  const yard = (get('YARD_MODERATION_API_KEY') ?? '').trim();
  return yard ? { apiKey: yard } : null;
}

/**
 * F-14: Lightweight server-side guard against obvious general-purpose homework/coding/essay
 * requests unrelated to campus life so they don't burn LLM calls.
 */
const OFF_TOPIC_PATTERNS = [
  /\b(write|draft|generate)\s+(me\s+)?(an?\s+|my\s+)?(essay|term paper|research paper|cover letter|resume|code|script|program|poem|story)\b/i,
  /\b(solve|compute|calculate|simplify|differentiate|integrate)\s+(this|the|my)\s+(equation|integral|derivative|calculus|algebra|math|homework|problem)\b/i,
  /\b(write|debug|fix|explain)\s+(this\s+)?(python|javascript|typescript|java|c\+\+|sql|html|css)\s+(code|function|script|query)\b/i,
  /\btranslate\s+(this|the following)\s+(paragraph|text|sentence|essay)\s+into\b/i,
];

export function isClearlyOffTopic(text: string): boolean {
  return OFF_TOPIC_PATTERNS.some((re) => re.test(text));
}

export const OFF_TOPIC_TEXT = [
  'I stick to campus life on Get Active — events, organizations, your plans, campus weather, and how to use the app.',
  'Try asking what is happening on campus today or this weekend!',
];
