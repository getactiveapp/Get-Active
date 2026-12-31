/**
 * Google Cloud Pub/Sub OIDC JWT verifier using Web Crypto (RS256) and Google's public JWKS.
 * Zero external dependencies; injectable fetch/clock for deterministic unit tests.
 */

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_SEC = 60;

export interface GoogleJwk {
  kid?: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
  use?: string;
}

export interface VerifiedOidcClaims {
  iss: string;
  aud: string;
  sub?: string;
  email?: string;
  email_verified?: boolean;
  exp: number;
  iat?: number;
  nbf?: number;
}

export interface VerifyOidcOptions {
  expectedAudience: string;
  expectedEmail?: string;
  fetchImpl?: typeof fetch;
  nowSec?: number;
  jwksUrl?: string;
}

let jwksCache: { keys: GoogleJwk[]; expiresAtMs: number } | null = null;

export function clearJwksCacheForTest(): void {
  jwksCache = null;
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment<T>(segment: string): T | null {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(segment));
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function fetchGoogleJwks(
  fetchImpl: typeof fetch,
  jwksUrl: string,
  nowMs: number,
): Promise<GoogleJwk[]> {
  if (jwksCache && nowMs < jwksCache.expiresAtMs) {
    return jwksCache.keys;
  }
  const res = await fetchImpl(jwksUrl, { method: 'GET' });
  if (!res.ok) {
    throw new Error('Failed to fetch Google OIDC JWKS');
  }
  const data = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  const cc = res.headers.get('cache-control') ?? '';
  const match = /max-age=(\d+)/i.exec(cc);
  const ttlSec = match ? Math.min(Math.max(Number(match[1]), 60), 86400) : 3600;
  jwksCache = { keys, expiresAtMs: nowMs + ttlSec * 1000 };
  return keys;
}

export async function verifyGoogleOidcToken(
  token: string,
  opts: VerifyOidcOptions,
): Promise<{ ok: true; claims: VerifiedOidcClaims } | { ok: false; reason: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed_jwt' };
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  const header = decodeJsonSegment<{ alg?: string; kid?: string }>(headerB64);
  const claims = decodeJsonSegment<Partial<VerifiedOidcClaims>>(payloadB64);
  if (!header || !claims) return { ok: false, reason: 'invalid_json' };
  if (header.alg !== 'RS256') return { ok: false, reason: 'unsupported_alg' };

  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (typeof claims.iss !== 'string' || !VALID_ISSUERS.has(claims.iss)) {
    return { ok: false, reason: 'invalid_issuer' };
  }
  if (claims.aud !== opts.expectedAudience) {
    return { ok: false, reason: 'invalid_audience' };
  }
  if (typeof claims.exp !== 'number' || nowSec > claims.exp + CLOCK_SKEW_SEC) {
    return { ok: false, reason: 'token_expired' };
  }
  if (typeof claims.nbf === 'number' && nowSec + CLOCK_SKEW_SEC < claims.nbf) {
    return { ok: false, reason: 'token_not_yet_valid' };
  }
  if (opts.expectedEmail) {
    if (claims.email !== opts.expectedEmail || claims.email_verified !== true) {
      return { ok: false, reason: 'invalid_email' };
    }
  }

  let keys: GoogleJwk[];
  try {
    keys = await fetchGoogleJwks(
      opts.fetchImpl ?? fetch,
      opts.jwksUrl ?? GOOGLE_JWKS_URL,
      nowSec * 1000,
    );
  } catch {
    return { ok: false, reason: 'jwks_fetch_failed' };
  }

  const jwk = keys.find((k) => k.kty === 'RSA' && (!header.kid || k.kid === header.kid));
  if (!jwk || !jwk.n || !jwk.e) {
    return { ok: false, reason: 'unknown_kid' };
  }

  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64UrlToBytes(sigB64),
      new TextEncoder().encode(headerB64 + '.' + payloadB64),
    );
    if (!verified) return { ok: false, reason: 'invalid_signature' };
  } catch {
    return { ok: false, reason: 'crypto_verify_error' };
  }

  return { ok: true, claims: claims as VerifiedOidcClaims };
}
