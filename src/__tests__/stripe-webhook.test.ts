/**
 * Stripe webhook (supabase/functions/stripe-webhook): signature verification (good, tampered,
 * replayed, wrong secret, malformed), which subscription an event is about, Stripe status shapes,
 * and the handler with an in-memory stand-in for public.stripe_apply_subscription that keeps
 * the same idempotency rule as the database (one apply per event id).
 */
import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  handleEvent,
  isActiveAlum,
  planOf,
  isEvent,
  periodEndOf,
  subscriptionIdOf,
  toApplyArgs,
  type ApplyArgs,
  type StripeEvent,
  type WebhookDeps,
} from '../../supabase/functions/stripe-webhook/lib/handler.ts';
import {
  parseSignatureHeader,
  signPayload,
  timingSafeEqual,
  verifyStripeSignature,
} from '../../supabase/functions/stripe-webhook/lib/signature.ts';
import {
  formEncode,
  keyMode,
  StripeError,
  stripeClient,
  usableKey,
  type StripeSubscription,
} from '../../supabase/functions/stripe-webhook/lib/stripe.ts';

const SECRET = 'whsec_test_secret_for_jest_only';
const NOW = 1_800_000_000;

const sub = (over: Partial<StripeSubscription> = {}): StripeSubscription => ({
  id: 'sub_Test000001',
  object: 'subscription',
  customer: 'cus_Test000001',
  status: 'active',
  start_date: NOW - 60,
  cancel_at_period_end: false,
  cancel_at: null,
  canceled_at: null,
  ended_at: null,
  metadata: { ga_plan: 'active_alum', user_id: 'u1' },
  items: { data: [{ current_period_end: NOW + 30 * 86400, price: { id: 'price_1' } }] },
  ...over,
});

const event = (
  type: string,
  object: Record<string, unknown>,
  id = 'evt_Test000001',
): StripeEvent => ({
  id,
  type,
  livemode: false,
  data: { object },
});

describe('Stripe signature', () => {
  const payload = JSON.stringify(event('customer.subscription.updated', { id: 'sub_Test000001' }));

  it('accepts a correctly signed payload', async () => {
    const header = await signPayload(payload, SECRET, NOW);
    expect(await verifyStripeSignature(payload, header, SECRET, { nowSeconds: NOW + 10 })).toEqual({
      ok: true,
      timestamp: NOW,
    });
  });

  it('accepts when one of several v1 signatures matches (secret roll)', async () => {
    const good = await signPayload(payload, SECRET, NOW);
    const header = 't=' + NOW + ',v1=' + '0'.repeat(64) + ',' + good.split(',')[1] + ',v0=abc';
    expect((await verifyStripeSignature(payload, header, SECRET, { nowSeconds: NOW })).ok).toBe(
      true,
    );
  });

  it('rejects a tampered body', async () => {
    const header = await signPayload(payload, SECRET, NOW);
    const r = await verifyStripeSignature(payload.replace('updated', 'deleted'), header, SECRET, {
      nowSeconds: NOW,
    });
    expect(r).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects the wrong secret', async () => {
    const header = await signPayload(payload, 'whsec_other', NOW);
    expect(await verifyStripeSignature(payload, header, SECRET, { nowSeconds: NOW })).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('rejects replays outside the 5 minute window, both directions', async () => {
    const header = await signPayload(payload, SECRET, NOW);
    expect(await verifyStripeSignature(payload, header, SECRET, { nowSeconds: NOW + 301 })).toEqual(
      {
        ok: false,
        reason: 'timestamp_out_of_range',
      },
    );
    expect(
      (await verifyStripeSignature(payload, header, SECRET, { nowSeconds: NOW - 301 })).ok,
    ).toBe(false);
  });

  it('rejects missing and malformed headers, and a missing secret', async () => {
    expect(await verifyStripeSignature(payload, null, SECRET)).toEqual({
      ok: false,
      reason: 'missing_header',
    });
    expect(await verifyStripeSignature(payload, 't=abc,v1=zz', SECRET)).toEqual({
      ok: false,
      reason: 'malformed_header',
    });
    expect(await verifyStripeSignature(payload, 'v1=' + 'a'.repeat(64), SECRET)).toEqual({
      ok: false,
      reason: 'malformed_header',
    });
    const header = await signPayload(payload, SECRET, NOW);
    expect(await verifyStripeSignature(payload, header, '', { nowSeconds: NOW })).toEqual({
      ok: false,
      reason: 'no_secret',
    });
  });

  it('parses headers and compares safely', () => {
    expect(parseSignatureHeader('t=12,v1=' + 'a'.repeat(64) + ',v1=nothex')).toEqual({
      timestamp: 12,
      v1: ['a'.repeat(64)],
    });
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('Stripe events and subscriptions', () => {
  it('validates the event envelope', () => {
    expect(isEvent(event('x', {}))).toBe(true);
    expect(isEvent({ id: 'evt_1', type: 'x', livemode: false, data: { object: {} } })).toBe(false);
    expect(isEvent({ id: 'nope', type: 'x', livemode: false, data: { object: {} } })).toBe(false);
    expect(isEvent(null)).toBe(false);
  });

  it('finds the subscription for every handled event shape', () => {
    expect(
      subscriptionIdOf(
        event('checkout.session.completed', { mode: 'subscription', subscription: 'sub_A' }),
      ),
    ).toBe('sub_A');
    expect(
      subscriptionIdOf(
        event('checkout.session.completed', { mode: 'payment', subscription: null }),
      ),
    ).toBeNull();
    expect(subscriptionIdOf(event('customer.subscription.deleted', { id: 'sub_B' }))).toBe('sub_B');
    expect(
      subscriptionIdOf(event('invoice.payment_failed', { subscription: { id: 'sub_C' } })),
    ).toBe('sub_C');
    expect(
      subscriptionIdOf(
        event('invoice.payment_failed', {
          parent: { subscription_details: { subscription: 'sub_D' } },
        }),
      ),
    ).toBe('sub_D');
    expect(subscriptionIdOf(event('invoice.paid', { subscription: 'sub_E' }))).toBeNull();
  });

  it('reads the period end from old and new API shapes, and scheduled cancels', () => {
    expect(periodEndOf(sub())).toBe(NOW + 30 * 86400);
    expect(periodEndOf(sub({ current_period_end: NOW + 5, items: { data: [] } }))).toBe(NOW + 5);
    expect(periodEndOf(sub({ cancel_at: NOW + 100 }))).toBe(NOW + 100);
  });

  it('only treats Active Alum subscriptions as memberships', () => {
    expect(isActiveAlum(sub())).toBe(true);
    expect(isActiveAlum(sub({ metadata: {} }))).toBe(false);
    expect(
      isActiveAlum(
        sub({
          metadata: {},
          items: { data: [{ price: { id: 'p', metadata: { ga_plan: 'active_alum' } } }] },
        }),
      ),
    ).toBe(true);
  });

  it('maps a subscription to the database call', () => {
    const args = toApplyArgs(
      event('invoice.payment_failed', {}),
      sub({ status: 'past_due', customer: { id: 'cus_X' }, cancel_at: NOW + 100 }),
    );
    expect(args).toEqual({
      p_event_id: 'evt_Test000001',
      p_event_type: 'invoice.payment_failed',
      p_customer_id: 'cus_X',
      p_subscription_id: 'sub_Test000001',
      p_status: 'past_due',
      p_started_at: new Date((NOW - 60) * 1000).toISOString(),
      p_period_end: new Date((NOW + 100) * 1000).toISOString(),
      p_cancel_at_period_end: true,
      p_ended_at: null,
      p_payment_failed: true,
      p_plan: 'active_alum',
    });
    expect(
      toApplyArgs(event('customer.subscription.updated', {}), sub(), 'active_member').p_plan,
    ).toBe('active_member');
  });

  it('tells Active Alum and Active Member subscriptions apart', () => {
    expect(planOf(sub())).toBe('active_alum');
    expect(planOf(sub({ metadata: { ga_plan: 'active_member' } }))).toBe('active_member');
    expect(
      planOf(
        sub({
          metadata: {},
          items: { data: [{ price: { id: 'p', metadata: { ga_plan: 'active_member' } } }] },
        }),
      ),
    ).toBe('active_member');
    expect(planOf(sub({ metadata: { ga_plan: 'something_else' } }))).toBeNull();
    expect(planOf(sub({ metadata: {} }))).toBeNull();
  });
});

/** In-memory stand-in with the database's rule: each event id is applied once. */
function fakeDeps(subscription: StripeSubscription | Error) {
  const seen = new Set<string>();
  const applied: ApplyArgs[] = [];
  const recorded: string[] = [];
  const deps: WebhookDeps = {
    livemode: false,
    getSubscription: jest.fn(async () => {
      if (subscription instanceof Error) throw subscription;
      return subscription;
    }),
    apply: async (args) => {
      if (seen.has(args.p_event_id)) return 'duplicate';
      seen.add(args.p_event_id);
      applied.push(args);
      return 'applied';
    },
    record: async (id, _type, outcome) => {
      if (seen.has(id)) return 'duplicate';
      seen.add(id);
      recorded.push(outcome);
      return outcome;
    },
  };
  return { deps, applied, recorded };
}

describe('webhook handler', () => {
  it('applies a completed checkout from the subscription read back from Stripe', async () => {
    const { deps, applied } = fakeDeps(sub());
    const e = event('checkout.session.completed', {
      mode: 'subscription',
      subscription: 'sub_Test000001',
      customer: 'cus_EVIL',
    });
    expect(await handleEvent(e, deps)).toBe('applied');
    expect(deps.getSubscription).toHaveBeenCalledWith('sub_Test000001');
    // The customer comes from Stripe's subscription, not the event body.
    expect(applied[0]?.p_customer_id).toBe('cus_Test000001');
  });

  it('is idempotent: the same event twice applies once', async () => {
    const { deps, applied } = fakeDeps(sub());
    const e = event('customer.subscription.updated', { id: 'sub_Test000001' });
    expect(await handleEvent(e, deps)).toBe('applied');
    expect(await handleEvent(e, deps)).toBe('duplicate');
    expect(applied).toHaveLength(1);
  });

  it('handles every subscribed event type', async () => {
    for (const [type, object] of [
      ['customer.subscription.created', { id: 'sub_Test000001' }],
      ['customer.subscription.updated', { id: 'sub_Test000001' }],
      ['customer.subscription.deleted', { id: 'sub_Test000001' }],
      ['invoice.payment_failed', { subscription: 'sub_Test000001' }],
    ] as const) {
      const { deps, applied } = fakeDeps(
        sub({ status: type.endsWith('deleted') ? 'canceled' : 'active' }),
      );
      expect(await handleEvent(event(type, object), deps)).toBe('applied');
      expect(applied[0]?.p_event_type).toBe(type);
    }
  });

  it('records but ignores other types, other plans, the other mode and missing subscriptions', async () => {
    let f = fakeDeps(sub());
    expect(await handleEvent(event('customer.created', {}), f.deps)).toBe('ignored_type');
    f = fakeDeps(sub({ metadata: {} }));
    expect(await handleEvent(event('customer.subscription.updated', { id: 'sub_X' }), f.deps)).toBe(
      'ignored_other_plan',
    );
    f = fakeDeps(sub());
    expect(
      await handleEvent(
        { ...event('customer.subscription.updated', { id: 'sub_X' }), livemode: true },
        f.deps,
      ),
    ).toBe('ignored_wrong_mode');
    f = fakeDeps(new StripeError('gone', 404, 'resource_missing', 'invalid_request_error'));
    expect(await handleEvent(event('customer.subscription.updated', { id: 'sub_X' }), f.deps)).toBe(
      'ignored_missing_subscription',
    );
    f = fakeDeps(sub());
    expect(await handleEvent(event('invoice.payment_failed', { subscription: null }), f.deps)).toBe(
      'ignored_no_subscription',
    );
    expect(f.applied).toHaveLength(0);
  });

  it('applies Active Member subscriptions with the active_member plan', async () => {
    const f = fakeDeps(sub({ metadata: { ga_plan: 'active_member', user_id: 'u2' } }));
    expect(
      await handleEvent(event('customer.subscription.updated', { id: 'sub_Test000001' }), f.deps),
    ).toBe('applied');
    expect(f.applied[0]?.p_plan).toBe('active_member');
    const g = fakeDeps(sub());
    await handleEvent(event('customer.subscription.created', { id: 'sub_Test000001' }), g.deps);
    expect(g.applied[0]?.p_plan).toBe('active_alum');
  });

  it('throws on Stripe outages so Stripe retries (nothing recorded)', async () => {
    const f = fakeDeps(new StripeError('down', 500, null, 'api_error'));
    await expect(
      handleEvent(event('customer.subscription.updated', { id: 'sub_X' }), f.deps),
    ).rejects.toThrow('down');
    expect(f.recorded).toHaveLength(0);
  });
});

describe('Stripe client', () => {
  it('form-encodes nested params like Stripe', () => {
    expect(
      formEncode({
        a: 1,
        line_items: [{ price: 'p', quantity: 1 }],
        m: { k: 'v w' },
        skip: undefined,
      }),
    ).toBe('a=1&line_items%5B0%5D%5Bprice%5D=p&line_items%5B0%5D%5Bquantity%5D=1&m%5Bk%5D=v%20w');
  });

  it('knows test and live keys and refuses live unless switched on', () => {
    expect(keyMode('sk_test_x')).toBe('test');
    expect(keyMode('sk_live_x')).toBe('live');
    expect(keyMode('pk_test_x')).toBeNull();
    expect(usableKey('sk_live_x', undefined)).toBeNull();
    expect(usableKey('sk_live_x', 'true')).toBe('live');
    expect(usableKey('sk_test_x', undefined)).toBe('test');
  });

  it('sends the key, version and idempotency key, and turns errors into StripeError', async () => {
    const fetchMock = jest.fn(async (_url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      expect(h.Authorization).toBe('Bearer sk_test_k');
      expect(h['Stripe-Version']).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(h['Idempotency-Key']).toBe('idem');
      return new Response(
        JSON.stringify({ error: { message: 'No such customer', code: 'resource_missing' } }),
        {
          status: 404,
        },
      );
    });
    const client = stripeClient('sk_test_k', fetchMock as unknown as typeof fetch);
    await expect(client.post('/customers', { email: 'a@b.c' }, 'idem')).rejects.toMatchObject({
      status: 404,
      code: 'resource_missing',
    });
  });

  it('keeps the two function copies of the Stripe client identical', () => {
    const root = join(__dirname, '../../supabase/functions');
    expect(readFileSync(join(root, 'active-alum-billing/lib/stripe.ts'), 'utf8')).toBe(
      readFileSync(join(root, 'stripe-webhook/lib/stripe.ts'), 'utf8'),
    );
  });
});
