/**
 * active-alum-billing helpers (supabase/functions/active-alum-billing/lib/billing.ts): only app
 * links can be return targets, the bounce page never redirects anywhere else, and only a real
 * recurring price can be sold.
 */
import { describe, expect, it } from '@jest/globals';

import {
  appRedirectFor,
  quoteFromPrice,
  returnPageUrl,
  safeAppReturn,
  DEFAULT_ACTIVE_MEMBER_RETURN,
} from '../../supabase/functions/active-alum-billing/lib/billing.ts';

const FN = 'https://vewkyqyamwawyxflxiln.supabase.co/functions/v1/active-alum-billing';

describe('return links', () => {
  it('allows only the Get Active app links', () => {
    expect(safeAppReturn('getactive-dev://alumni/active-alum')).toBe(
      'getactive-dev://alumni/active-alum',
    );
    expect(safeAppReturn('https://evil.example/alumni/active-alum')).toBe(
      'getactive://alumni/active-alum',
    );
    expect(safeAppReturn('getactive://alumni/active-alum?x=1')).toBe(
      'getactive://alumni/active-alum',
    );
    expect(safeAppReturn(undefined)).toBe('getactive://alumni/active-alum');
  });

  it('round-trips through the https bounce page', () => {
    const page = returnPageUrl(FN, 'checkout-success', 'getactive-preview://alumni/active-alum');
    expect(page.startsWith(FN + '?')).toBe(true);
    expect(appRedirectFor(page)).toBe(
      'getactive-preview://alumni/active-alum?billing=checkout-success',
    );
  });

  it('never bounces to anything but the app', () => {
    expect(appRedirectFor(FN + '?return=portal&to=https%3A%2F%2Fevil.example')).toBe(
      'getactive://alumni/active-alum?billing=portal',
    );
    expect(appRedirectFor(FN + '?return=elsewhere')).toBeNull();
    expect(appRedirectFor(FN)).toBeNull();
  });
});

describe('Active Member return links', () => {
  it('allows the Active Member screen and falls back to it for that plan', () => {
    expect(safeAppReturn('getactive-dev://active-member')).toBe('getactive-dev://active-member');
    expect(safeAppReturn('getactive:///active-member')).toBe('getactive:///active-member');
    expect(safeAppReturn(undefined, DEFAULT_ACTIVE_MEMBER_RETURN)).toBe(
      'getactive://active-member',
    );
    expect(safeAppReturn('https://evil.example/active-member', DEFAULT_ACTIVE_MEMBER_RETURN)).toBe(
      'getactive://active-member',
    );
    expect(safeAppReturn('getactive://active-member/../x')).toBe('getactive://alumni/active-alum');
  });

  it('bounces back to the Active Member screen', () => {
    const page = returnPageUrl(
      FN,
      'checkout-success',
      'getactive-dev://active-member',
      DEFAULT_ACTIVE_MEMBER_RETURN,
    );
    expect(appRedirectFor(page)).toBe('getactive-dev://active-member?billing=checkout-success');
  });
});

describe('price quote', () => {
  const price = {
    id: 'price_1',
    active: true,
    currency: 'usd',
    unit_amount: 499,
    recurring: { interval: 'month' as const, interval_count: 1 },
  };
  it('sells an active monthly price', () => {
    expect(quoteFromPrice(price, true)).toEqual({
      price_id: 'price_1',
      amount: 499,
      currency: 'usd',
      interval: 'month',
      interval_count: 1,
      test_mode: true,
    });
  });
  it('refuses missing, archived, one-time or amountless prices', () => {
    expect(quoteFromPrice(undefined, true)).toBeNull();
    expect(quoteFromPrice({ ...price, active: false }, true)).toBeNull();
    expect(quoteFromPrice({ ...price, recurring: null }, true)).toBeNull();
    expect(quoteFromPrice({ ...price, unit_amount: null }, true)).toBeNull();
  });
});
