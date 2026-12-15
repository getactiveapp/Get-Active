// Minimal Stripe REST client for Edge Functions (no SDK): form-encoded requests, a pinned API
// version, idempotency keys and typed errors. The secret key is only ever read from the function's
// environment and never logged or returned.
//
// The same file is used by active-alum-billing and stripe-webhook (each function is deployed on
// its own, so each has a copy; src/__tests__/stripe-webhook.test.ts checks the copies match).

export const STRIPE_API = 'https://api.stripe.com/v1';
export const STRIPE_VERSION = '2025-03-31.basil';
/** Marks Stripe objects that belong to Active Alum (product, price, subscription metadata). */
export const ACTIVE_ALUM_PLAN = 'active_alum';
export const DEFAULT_PRICE_LOOKUP_KEY = 'active_alum_monthly';
/** Marks Stripe objects that belong to the paid Active Member plan for approved students. */
export const ACTIVE_MEMBER_PLAN = 'active_member';
export const DEFAULT_ACTIVE_MEMBER_PRICE_LOOKUP_KEY = 'active_member_monthly';

export type BillingPlan = 'active_alum' | 'active_member';
export const BILLING_PLANS: readonly BillingPlan[] = ['active_alum', 'active_member'];
export const isBillingPlan = (v: unknown): v is BillingPlan =>
  typeof v === 'string' && (BILLING_PLANS as readonly string[]).includes(v);

export type StripeMode = 'test' | 'live';

/** Which mode a secret key is for. Live keys are refused unless live mode is switched on. */
export function keyMode(key: string | undefined): StripeMode | null {
  if (!key) return null;
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test';
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live';
  return null;
}

export function usableKey(
  key: string | undefined,
  allowLive: string | undefined,
): StripeMode | null {
  const mode = keyMode(key);
  if (mode === 'live' && allowLive !== 'true') return null;
  return mode;
}

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly type: string | null,
  ) {
    super(message);
    this.name = 'StripeError';
  }
}

type Param = string | number | boolean | null | undefined | Param[] | { [key: string]: Param };

/** Stripe's bracket form encoding: a[b][0]=x. */
export function formEncode(params: Record<string, Param>): string {
  const out: string[] = [];
  const walk = (prefix: string, value: Param) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(prefix + '[' + i + ']', v));
    } else if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(prefix + '[' + k + ']', v);
    } else {
      out.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(String(value)));
    }
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return out.join('&');
}

export interface StripeClient {
  get<T>(path: string, params?: Record<string, Param>): Promise<T>;
  post<T>(path: string, params: Record<string, Param>, idempotencyKey?: string): Promise<T>;
}

export function stripeClient(
  secretKey: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 20_000,
): StripeClient {
  const call = async <T>(
    method: 'GET' | 'POST',
    path: string,
    params: Record<string, Param> = {},
    idempotencyKey?: string,
  ): Promise<T> => {
    const query = formEncode(params);
    const url = STRIPE_API + path + (method === 'GET' && query ? '?' + query : '');
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + secretKey,
      'Stripe-Version': STRIPE_VERSION,
    };
    if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const res = await fetchImpl(url, {
      method,
      headers,
      body: method === 'POST' ? query : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string; type?: string };
    };
    if (!res.ok) {
      const e = body.error ?? {};
      throw new StripeError(
        'Stripe ' +
          method +
          ' ' +
          path.split('?')[0] +
          ' HTTP ' +
          res.status +
          ': ' +
          (e.message ?? 'error'),
        res.status,
        e.code ?? null,
        e.type ?? null,
      );
    }
    return body as T;
  };
  return {
    get: (path, params) => call('GET', path, params),
    post: (path, params, key) => call('POST', path, params, key),
  };
}

// --- The parts of Stripe objects we read -------------------------------------------------------

export interface StripePrice {
  id: string;
  active: boolean;
  currency: string;
  unit_amount: number | null;
  lookup_key?: string | null;
  metadata?: Record<string, string>;
  recurring?: { interval: 'day' | 'week' | 'month' | 'year'; interval_count: number } | null;
}

export interface StripeSubscription {
  id: string;
  object: 'subscription';
  customer: string | { id: string };
  status: string;
  start_date: number;
  cancel_at_period_end: boolean;
  cancel_at?: number | null;
  canceled_at?: number | null;
  ended_at?: number | null;
  /** Before API 2025-03-31 the period lives on the subscription. */
  current_period_end?: number | null;
  metadata?: Record<string, string>;
  items?: {
    data: {
      current_period_end?: number | null;
      price?: { id: string; lookup_key?: string | null; metadata?: Record<string, string> } | null;
    }[];
  };
}

export const idOf = (v: string | { id: string } | null | undefined): string | null =>
  typeof v === 'string' ? v : (v?.id ?? null);
