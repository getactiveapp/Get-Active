// Stripe webhook signature check (https://docs.stripe.com/webhooks#verify-manually):
// Stripe-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.payload" with the endpoint secret>.
// Several v1 values can be present while a secret is being rolled. Old timestamps are refused to
// stop replays. Uses Web Crypto, so it runs the same in Deno and in Node / Jest.

export const DEFAULT_TOLERANCE_SECONDS = 300;

export type SignatureResult = { ok: true; timestamp: number } | { ok: false; reason: string };

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares two strings without stopping at the first difference. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

export function parseSignatureHeader(header: string): { timestamp: number | null; v1: string[] } {
  let timestamp: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't' && /^\d{1,12}$/.test(v)) timestamp = Number(v);
    else if (k === 'v1' && /^[0-9a-f]{64}$/.test(v)) v1.push(v);
  }
  return { timestamp, v1 };
}

export async function verifyStripeSignature(
  payload: string,
  header: string | null,
  secret: string,
  options: { toleranceSeconds?: number; nowSeconds?: number } = {},
): Promise<SignatureResult> {
  if (!secret) return { ok: false, reason: 'no_secret' };
  if (!header) return { ok: false, reason: 'missing_header' };
  const { timestamp, v1 } = parseSignatureHeader(header);
  if (timestamp === null || v1.length === 0) return { ok: false, reason: 'malformed_header' };
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (Math.abs(now - timestamp) > tolerance) return { ok: false, reason: 'timestamp_out_of_range' };
  const expected = await hmacSha256Hex(secret, timestamp + '.' + payload);
  if (!v1.some((s) => timingSafeEqual(s, expected))) return { ok: false, reason: 'bad_signature' };
  return { ok: true, timestamp };
}

/** Builds a header the way Stripe does (tests and the DEV e2e script). */
export async function signPayload(
  payload: string,
  secret: string,
  timestamp: number,
): Promise<string> {
  return 't=' + timestamp + ',v1=' + (await hmacSha256Hex(secret, timestamp + '.' + payload));
}
