/**
 * Google Play Developer API v3 client using Web Crypto RS256 service-account JWTs.
 * Zero third-party dependencies; runs identically in Deno Edge Functions and Node 24/Jest.
 */
import type { SubscriptionPurchaseV2 } from './mapping.ts';

const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3';

export interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export function parseServiceAccountJson(raw: string | undefined): ServiceAccountCredentials | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccountCredentials>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.includes('@') &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('BEGIN PRIVATE KEY')
    ) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key,
        token_uri: typeof parsed.token_uri === 'string' ? parsed.token_uri : DEFAULT_TOKEN_URI,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlEncodeJson(obj: unknown): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function signServiceAccountJwt(
  creds: ServiceAccountCredentials,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = base64UrlEncodeJson({ alg: 'RS256', typ: 'JWT' });
  const payload = base64UrlEncodeJson({
    iss: creds.client_email,
    scope: ANDROID_PUBLISHER_SCOPE,
    aud: creds.token_uri ?? DEFAULT_TOKEN_URI,
    iat: nowSec,
    exp: nowSec + 3600,
  });
  const signingInput = header + '.' + payload;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(creds.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  );
  return signingInput + '.' + base64UrlEncodeBytes(new Uint8Array(sig));
}

export interface GooglePlayClient {
  getSubscriptionV2(packageName: string, purchaseToken: string): Promise<SubscriptionPurchaseV2>;
  acknowledgeSubscription(
    packageName: string,
    productId: string,
    purchaseToken: string,
  ): Promise<void>;
}

export class GooglePlayApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GooglePlayApiError';
  }
}

export function createGooglePlayClient(
  creds: ServiceAccountCredentials,
  fetchImpl: typeof fetch = fetch,
): GooglePlayClient {
  let cachedToken: { token: string; expiresAtMs: number } | null = null;

  async function getAccessToken(): Promise<string> {
    if (cachedToken && Date.now() < cachedToken.expiresAtMs - 60_000) {
      return cachedToken.token;
    }
    const assertion = await signServiceAccountJwt(creds);
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });
    const res = await fetchImpl(creds.token_uri ?? DEFAULT_TOKEN_URI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new GooglePlayApiError(res.status, 'Failed to obtain Google OAuth access token');
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new GooglePlayApiError(502, 'Google OAuth response missing access_token');
    }
    cachedToken = {
      token: data.access_token,
      expiresAtMs: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return cachedToken.token;
  }

  return {
    async getSubscriptionV2(
      packageName: string,
      purchaseToken: string,
    ): Promise<SubscriptionPurchaseV2> {
      const accessToken = await getAccessToken();
      const url =
        ANDROID_PUBLISHER_BASE +
        '/applications/' +
        encodeURIComponent(packageName) +
        '/purchases/subscriptionsv2/tokens/' +
        encodeURIComponent(purchaseToken);
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + accessToken },
      });
      if (!res.ok) {
        throw new GooglePlayApiError(
          res.status,
          res.status === 404 || res.status === 410
            ? 'Google Play purchase token was not found or has expired.'
            : 'Google Play could not verify this purchase.',
        );
      }
      return (await res.json()) as SubscriptionPurchaseV2;
    },

    async acknowledgeSubscription(
      packageName: string,
      productId: string,
      purchaseToken: string,
    ): Promise<void> {
      const accessToken = await getAccessToken();
      const url =
        ANDROID_PUBLISHER_BASE +
        '/applications/' +
        encodeURIComponent(packageName) +
        '/purchases/subscriptions/' +
        encodeURIComponent(productId) +
        '/tokens/' +
        encodeURIComponent(purchaseToken) +
        ':acknowledge';
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        throw new GooglePlayApiError(res.status, 'Failed to acknowledge Google Play subscription');
      }
    },
  };
}
