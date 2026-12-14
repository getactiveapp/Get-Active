import { describe, expect, it } from '@jest/globals';

import type { AlumniMembership } from '@/types/database';

import { formatPrice, hasPaidHistory, isStripeHostedUrl, membershipView } from '../billing';

const NOW = new Date('2026-12-14T12:00:00Z');
const m = (over: Partial<AlumniMembership> = {}): AlumniMembership => ({
  id: 'm',
  user_id: 'u',
  university_id: 'csu',
  source: 'stripe',
  status: 'active',
  starts_at: '2026-12-01T00:00:00Z',
  ends_at: '2027-01-04T00:00:00Z',
  current_period_end: '2027-01-01T00:00:00Z',
  cancel_at_period_end: false,
  provider_ref: 'sub_1',
  granted_by: null,
  reason: null,
  ended_at: null,
  ended_by: null,
  end_reason: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '',
  ...over,
});

describe('membershipView', () => {
  it('covers every state', () => {
    expect(membershipView([], NOW)).toEqual({ kind: 'none' });
    expect(membershipView([m()], NOW)).toMatchObject({
      kind: 'active',
      renewsOn: '2027-01-01T00:00:00Z',
    });
    expect(membershipView([m({ cancel_at_period_end: true })], NOW)).toMatchObject({
      kind: 'canceling',
      endsOn: '2027-01-01T00:00:00Z',
    });
    expect(membershipView([m({ status: 'past_due' })], NOW).kind).toBe('past_due');
    expect(
      membershipView([m({ status: 'expired', ends_at: '2026-12-10T00:00:00Z' })], NOW),
    ).toMatchObject({
      kind: 'ended',
      endedOn: '2026-12-10T00:00:00Z',
    });
    expect(membershipView([m({ source: 'complimentary', provider_ref: null })], NOW).kind).toBe(
      'complimentary',
    );
  });

  it('prefers a current membership over older rows, and active over past due', () => {
    const rows = [
      m({ id: 'new', status: 'past_due' }),
      m({ id: 'comp', source: 'complimentary', provider_ref: null }),
    ];
    expect(membershipView(rows, NOW)).toMatchObject({ kind: 'complimentary' });
  });

  it('treats a membership past its end as not current', () => {
    expect(membershipView([m({ ends_at: '2026-12-13T00:00:00Z' })], NOW).kind).toBe('ended');
  });
});

describe('billing helpers', () => {
  it('formats prices', () => {
    expect(
      formatPrice({ amount: 499, currency: 'usd', interval: 'month', interval_count: 1 }),
    ).toBe('$4.99 / month');
    expect(
      formatPrice({ amount: 5000, currency: 'eur', interval: 'month', interval_count: 3 }),
    ).toBe('50.00 EUR / 3 months');
  });
  it('only trusts Stripe-hosted https pages', () => {
    expect(isStripeHostedUrl('https://checkout.stripe.com/c/pay/cs_test')).toBe(true);
    expect(isStripeHostedUrl('https://billing.stripe.com/p/session/x')).toBe(true);
    expect(isStripeHostedUrl('http://checkout.stripe.com/c')).toBe(false);
    expect(isStripeHostedUrl('https://checkout.stripe.com.evil.example/c')).toBe(false);
    expect(isStripeHostedUrl(undefined)).toBe(false);
  });
  it('knows when there is billing history', () => {
    expect(hasPaidHistory([m()])).toBe(true);
    expect(hasPaidHistory([m({ source: 'complimentary', provider_ref: null })])).toBe(false);
  });
});
