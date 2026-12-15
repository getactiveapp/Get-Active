// Pure helpers for active-alum-billing (tested in src/__tests__/active-alum-billing.test.ts).

import type { StripePrice } from './stripe.ts';

/** The app links Stripe may send members back to (one per app variant). */
export const APP_RETURN =
  /^(getactive|getactive-dev|getactive-preview):\/\/\/?(alumni\/active-alum|active-member)$/;
export const DEFAULT_RETURN = 'getactive://alumni/active-alum';
export const DEFAULT_ACTIVE_MEMBER_RETURN = 'getactive://active-member';

export type ReturnKind = 'checkout-success' | 'checkout-canceled' | 'portal';
const RETURN_KINDS: readonly ReturnKind[] = ['checkout-success', 'checkout-canceled', 'portal'];

export function safeAppReturn(value: unknown, fallback: string = DEFAULT_RETURN): string {
  return typeof value === 'string' && APP_RETURN.test(value) ? value : fallback;
}

/** The https URL Stripe redirects to; it bounces to the app (Stripe needs an https URL). */
export function returnPageUrl(
  functionUrl: string,
  kind: ReturnKind,
  appReturn: string,
  fallback?: string,
): string {
  const u = new URL(functionUrl);
  u.searchParams.set('return', kind);
  u.searchParams.set('to', safeAppReturn(appReturn, fallback));
  return u.toString();
}

/** Where the bounce page sends the browser: only the allow-listed app link, never anything else. */
export function appRedirectFor(requestUrl: string): string | null {
  const u = new URL(requestUrl);
  const kind = u.searchParams.get('return');
  if (!kind || !(RETURN_KINDS as readonly string[]).includes(kind)) return null;
  return safeAppReturn(u.searchParams.get('to')) + '?billing=' + kind;
}

export interface PriceQuote {
  price_id: string;
  amount: number;
  currency: string;
  interval: 'day' | 'week' | 'month' | 'year';
  interval_count: number;
  test_mode: boolean;
}

/** Only an active, recurring price with an amount can be sold. */
export function quoteFromPrice(
  price: StripePrice | undefined,
  testMode: boolean,
): PriceQuote | null {
  if (!price || !price.active || price.unit_amount === null || !price.recurring) return null;
  return {
    price_id: price.id,
    amount: price.unit_amount,
    currency: price.currency,
    interval: price.recurring.interval,
    interval_count: price.recurring.interval_count,
    test_mode: testMode,
  };
}

/** Subscription statuses that mean the member already has (or owes on) a membership. */
export const OPEN_SUBSCRIPTION = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);
