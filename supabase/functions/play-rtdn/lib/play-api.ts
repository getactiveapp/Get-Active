/**
 * Pure Google Play Billing v2 subscription mapping, product catalog, and hashing helpers.
 * Used by both play-billing and play-rtdn Edge Functions and covered by Jest unit tests.
 */

export type BillingPlan = 'active_alum' | 'active_member';

export interface PlayProductSpec {
  plan: BillingPlan;
  productId: string;
  basePlanId: string;
}

export const DEFAULT_PLAY_PACKAGE_NAME = 'com.getactive.app';

export const PLAY_PRODUCTS: Record<BillingPlan, PlayProductSpec> = {
  active_member: {
    plan: 'active_member',
    productId: 'get_active_member_monthly',
    basePlanId: 'monthly',
  },
  active_alum: {
    plan: 'active_alum',
    productId: 'get_active_alum_monthly',
    basePlanId: 'monthly',
  },
};

export function planFromProductId(productId: string | null | undefined): BillingPlan | null {
  if (!productId) return null;
  if (productId === PLAY_PRODUCTS.active_member.productId) return 'active_member';
  if (productId === PLAY_PRODUCTS.active_alum.productId) return 'active_alum';
  return null;
}

export function isBillingPlan(value: unknown): value is BillingPlan {
  return value === 'active_alum' || value === 'active_member';
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Deterministic 64-char hex obfuscatedExternalAccountId for Google Play Billing.
 * Google Play enforces a max length of 64 characters for obfuscatedAccountId.
 */
export async function computeObfuscatedAccountId(userId: string): Promise<string> {
  return sha256Hex('ga-play:' + userId);
}

/** Subset of Google Play Developer API SubscriptionPurchaseV2 response we use. */
export interface SubscriptionPurchaseV2 {
  kind?: string;
  regionCode?: string;
  startTime?: string;
  subscriptionState?:
    | 'SUBSCRIPTION_STATE_UNSPECIFIED'
    | 'SUBSCRIPTION_STATE_PENDING'
    | 'SUBSCRIPTION_STATE_ACTIVE'
    | 'SUBSCRIPTION_STATE_PAUSED'
    | 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
    | 'SUBSCRIPTION_STATE_ON_HOLD'
    | 'SUBSCRIPTION_STATE_CANCELED'
    | 'SUBSCRIPTION_STATE_EXPIRED'
    | 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED'
    | string;
  linkedPurchaseToken?: string;
  acknowledgementState?:
    | 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED'
    | 'ACKNOWLEDGEMENT_STATE_PENDING'
    | 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
    | string;
  latestOrderId?: string;
  externalAccountIdentifiers?: {
    externalAccountId?: string;
    obfuscatedExternalAccountId?: string;
    obfuscatedExternalProfileId?: string;
  };
  canceledStateContext?: {
    userInitiatedCancellation?: { cancelTime?: string };
    systemInitiatedCancellation?: Record<string, unknown>;
    developerInitiatedCancellation?: Record<string, unknown>;
    replacementCancellation?: Record<string, unknown>;
  };
  lineItems?: Array<{
    productId?: string;
    expiryTime?: string;
    autoRenewingPlan?: {
      autoRenewEnabled?: boolean;
    };
    offerDetails?: {
      basePlanId?: string;
      offerId?: string;
    };
  }>;
}

export type MappedMembershipStatus = 'active' | 'past_due' | 'canceled' | 'expired';

export interface MappedPlaySubscription {
  plan: BillingPlan;
  productId: string;
  basePlanId: string | null;
  subscriptionState: string;
  status: MappedMembershipStatus | 'pending';
  startsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  acknowledged: boolean;
  latestOrderId: string | null;
  linkedPurchaseToken: string | null;
  obfuscatedExternalAccountId: string | null;
  endReason: string | null;
}

/**
 * Map a Google Play purchases.subscriptionsv2.get response into our membership state.
 * Fails closed (returns null) if the subscription doesn't contain a recognized product
 * or doesn't match the expected plan.
 */
export function mapSubscriptionV2ToMembership(
  sub: SubscriptionPurchaseV2,
  expectedPlan?: BillingPlan,
  now: Date = new Date(),
  forcedRevocation = false,
): MappedPlaySubscription | null {
  const items = Array.isArray(sub.lineItems) ? sub.lineItems : [];
  const matched = items.find((item) => {
    const plan = planFromProductId(item.productId);
    if (!plan) return false;
    return expectedPlan ? plan === expectedPlan : true;
  });
  if (!matched || !matched.productId) return null;

  const plan = planFromProductId(matched.productId);
  if (!plan) return null;

  const state = sub.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED';
  const expiryIso = matched.expiryTime ?? null;
  const expiryDate = expiryIso ? new Date(expiryIso) : null;
  const expiryInFuture =
    expiryDate !== null && !Number.isNaN(expiryDate.getTime()) && expiryDate > now;
  const autoRenew = matched.autoRenewingPlan?.autoRenewEnabled ?? false;

  let status: MappedMembershipStatus | 'pending';
  let cancelAtPeriodEnd = false;
  let endReason: string | null = null;

  if (forcedRevocation) {
    status = 'canceled';
    cancelAtPeriodEnd = true;
    endReason = 'google_play_revoked';
  } else {
    switch (state) {
      case 'SUBSCRIPTION_STATE_PENDING':
        status = 'pending';
        cancelAtPeriodEnd = false;
        break;
      case 'SUBSCRIPTION_STATE_ACTIVE':
      case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
        status = 'active';
        cancelAtPeriodEnd = !autoRenew;
        break;
      case 'SUBSCRIPTION_STATE_CANCELED':
        // User canceled auto-renew, or system/developer canceled.
        // If expiry is still in the future, access continues until period end (cancel_at_period_end = true).
        if (expiryInFuture) {
          status = 'active';
          cancelAtPeriodEnd = true;
        } else {
          status = 'canceled';
          cancelAtPeriodEnd = true;
          endReason = 'google_play_canceled';
        }
        break;
      case 'SUBSCRIPTION_STATE_ON_HOLD':
      case 'SUBSCRIPTION_STATE_PAUSED':
        // Account hold / pause: entitlement paused until payment recovers (matches Stripe past_due).
        status = 'past_due';
        cancelAtPeriodEnd = false;
        endReason =
          state === 'SUBSCRIPTION_STATE_ON_HOLD' ? 'google_play_on_hold' : 'google_play_paused';
        break;
      case 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED':
        status = 'canceled';
        cancelAtPeriodEnd = true;
        endReason = 'google_play_pending_canceled';
        break;
      case 'SUBSCRIPTION_STATE_EXPIRED':
      default:
        status = 'expired';
        cancelAtPeriodEnd = true;
        endReason = 'google_play_expired';
        break;
    }
  }

  return {
    plan,
    productId: matched.productId,
    basePlanId: matched.offerDetails?.basePlanId ?? PLAY_PRODUCTS[plan].basePlanId,
    subscriptionState: state,
    status,
    startsAt: sub.startTime ?? null,
    currentPeriodEnd: expiryIso,
    cancelAtPeriodEnd,
    acknowledged: sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    latestOrderId: sub.latestOrderId ?? null,
    linkedPurchaseToken: sub.linkedPurchaseToken ?? null,
    obfuscatedExternalAccountId:
      sub.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
    endReason,
  };
}

/**
 * Google Play Developer API v3 client using Web Crypto RS256 service-account JWTs.
 * Zero third-party dependencies; runs identically in Deno Edge Functions and Node 24/Jest.
 */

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
