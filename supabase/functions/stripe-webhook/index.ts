// Stripe webhook for paid Active Alum and Active Member subscriptions (spec §52 "Signed/idempotent webhooks", §53). Deployed with
// verify_jwt = false: Stripe can't send a Supabase JWT, so every request must instead carry a valid
// Stripe-Signature for the raw body. Invalid signatures get 400 and change nothing.
//
// Events: checkout.session.completed, customer.subscription.created / updated / deleted,
// invoice.payment_failed. The subscription is read back from Stripe and applied with
// public.stripe_apply_subscription (service role), which records the event id so a retried or
// duplicated event is applied once. Errors return 500 so Stripe retries.
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (Supabase function secrets, never in the repo).
import { createClient } from 'npm:@supabase/supabase-js@2';

import { handleEvent, isEvent, type ApplyArgs, type DisputeOrRefundArgs } from './lib/handler.ts';
import { verifyStripeSignature } from './lib/signature.ts';
import { stripeClient, usableKey, type StripeSubscription } from './lib/stripe.ts';

const MAX_BODY = 512 * 1024;
const env = (name: string) => Deno.env.get(name);

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' });

  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const stripeKey = env('STRIPE_SECRET_KEY') ?? '';
  const webhookSecret = env('STRIPE_WEBHOOK_SECRET') ?? '';
  const mode = usableKey(stripeKey, env('STRIPE_ALLOW_LIVE'));
  if (!url || !serviceKey || !mode || !webhookSecret) {
    console.error('stripe-webhook: configuration missing');
    return reply(500, { error: 'Not configured' });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY) return reply(413, { error: 'Too large' });
  const signature = await verifyStripeSignature(
    raw,
    req.headers.get('Stripe-Signature'),
    webhookSecret,
  );
  if (!signature.ok) {
    console.warn('stripe-webhook: signature rejected', signature.reason);
    return reply(400, { error: 'Invalid signature' });
  }

  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return reply(400, { error: 'Invalid JSON' });
  }
  if (!isEvent(event)) return reply(400, { error: 'Not a Stripe event' });

  const stripe = stripeClient(stripeKey);
  const service = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const outcome = await handleEvent(event, {
      livemode: mode === 'live',
      getSubscription: (id) =>
        stripe.get<StripeSubscription>('/subscriptions/' + encodeURIComponent(id), {
          expand: ['items.data.price'],
        }),
      apply: async (args: ApplyArgs) => {
        const { data, error } = await service.rpc('stripe_apply_subscription', args);
        if (error) throw new Error('apply failed: ' + error.code + ' ' + error.message);
        return String(data);
      },
      applyDisputeOrRefund: async (args: DisputeOrRefundArgs) => {
        const { data, error } = await service.rpc('stripe_apply_dispute_or_refund', args);
        if (error) throw new Error('dispute/refund failed: ' + error.code + ' ' + error.message);
        return String(data);
      },
      clearOpenCheckout: async (userId, plan) => {
        await service.rpc('billing_clear_open_checkout', { p_user_id: userId, p_plan: plan });
      },
      record: async (eventId, eventType, result) => {
        const { data, error } = await service.rpc('stripe_record_event', {
          p_event_id: eventId,
          p_event_type: eventType,
          p_outcome: result,
        });
        if (error) throw new Error('record failed: ' + error.code + ' ' + error.message);
        return String(data);
      },
    });
    return reply(200, { received: true, outcome });
  } catch (e) {
    console.error(
      'stripe-webhook: failed',
      event.id,
      event.type,
      e instanceof Error ? e.message : 'error',
    );
    return reply(500, { error: 'Try again' });
  }
});
