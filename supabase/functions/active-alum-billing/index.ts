// Paid Active Alum: checkout and Customer Portal links (spec §52, §53). The app opens the returned
// Stripe URL in the phone's browser (outside web checkout), so Get Active never sees card details.
//
// POST { action: 'quote' }                      -> the current Active Alum price
// POST { action: 'checkout', return_url }      -> { url } of a Stripe Checkout Session (subscription)
// POST { action: 'portal', return_url }        -> { url } of a Stripe Customer Portal session
// Every POST takes an optional plan: 'active_alum' (default) or 'active_member' (approved students,
// $4.99 / month). Who may buy which plan is decided in the database
// (public.billing_prepare_session(user, kind, plan)).
// GET  ?return=checkout-success|checkout-canceled|portal&to=<app link>
//                                               -> 302 back into the app (Stripe needs https URLs)
//
// Deployed with verify_jwt = false because Stripe's browser redirect (GET) carries no JWT; every
// POST checks the member's session JWT itself. Who may buy is decided in the database
// (public.billing_prepare_session: verified Alumni only, no current membership, rate limit), and
// the Stripe customer is created and mapped here, server-side. Membership itself only changes when
// the signed webhook (stripe-webhook) applies Stripe's subscription state.
//
// Secrets: STRIPE_SECRET_KEY (test key on DEV), optional STRIPE_PORTAL_CONFIGURATION,
// STRIPE_ACTIVE_ALUM_LOOKUP_KEY (default active_alum_monthly), STRIPE_ALLOW_LIVE=true for live keys.
import { createClient } from 'npm:@supabase/supabase-js@2';

import {
  appRedirectFor,
  DEFAULT_ACTIVE_MEMBER_RETURN,
  OPEN_SUBSCRIPTION,
  quoteFromPrice,
  returnPageUrl,
  safeAppReturn,
  type PriceQuote,
} from './lib/billing.ts';
import {
  ACTIVE_ALUM_PLAN,
  ACTIVE_MEMBER_PLAN,
  DEFAULT_ACTIVE_MEMBER_PRICE_LOOKUP_KEY,
  DEFAULT_PRICE_LOOKUP_KEY,
  isBillingPlan,
  type BillingPlan,
  StripeError,
  stripeClient,
  usableKey,
  type StripePrice,
} from './lib/stripe.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
const env = (name: string) => Deno.env.get(name);
const anonKey = () => env('SUPABASE_ANON_KEY') ?? env('SUPABASE_PUBLISHABLE_KEY') ?? '';
const MEMBER_CODES = new Set(['P0002', '42501', '23505', '54000', '22023']);
const UNAVAILABLE = 'Active Alum checkout isn’t available right now. Try again soon.';

const priceCache = new Map<BillingPlan, { at: number; price: StripePrice | undefined }>();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  // Browser coming back from Stripe: send it into the app.
  if (req.method === 'GET') {
    const to = appRedirectFor(req.url);
    if (!to) return new Response('Not found', { status: 404 });
    return new Response('Return to Get Active: ' + to, {
      status: 302,
      headers: { Location: to, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' },
    });
  }
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });

  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const stripeKey = env('STRIPE_SECRET_KEY') ?? '';
  const mode = usableKey(stripeKey, env('STRIPE_ALLOW_LIVE'));
  if (!url || !anonKey() || !serviceKey || !mode) {
    console.error('active-alum-billing: configuration missing');
    return json(500, { error: UNAVAILABLE });
  }

  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return json(401, { error: 'Sign in to manage Active Alum.' });
  const userClient = createClient(url, anonKey(), {
    global: { headers: { Authorization: 'Bearer ' + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: 'Sign in to manage Active Alum.' });
  const userId = userData.user.id;

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 2048) return json(413, { error: 'Request too large.' });
    body = JSON.parse(raw || '{}') as Record<string, unknown>;
  } catch {
    return json(400, { error: 'Send { action }.' });
  }
  const action = body.action;
  if (action !== 'quote' && action !== 'checkout' && action !== 'portal') {
    return json(400, { error: 'Unknown action.' });
  }

  const stripe = stripeClient(stripeKey);
  const service = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const functionUrl = url.replace(/\/$/, '') + '/functions/v1/active-alum-billing';
  // No plan = Active Alum, so older app builds keep working.
  if (body.plan !== undefined && !isBillingPlan(body.plan))
    return json(400, { error: 'Unknown plan.' });
  const plan: BillingPlan = isBillingPlan(body.plan) ? body.plan : ACTIVE_ALUM_PLAN;
  const fallbackReturn = plan === ACTIVE_MEMBER_PLAN ? DEFAULT_ACTIVE_MEMBER_RETURN : undefined;
  const appReturn = safeAppReturn(body.return_url, fallbackReturn);
  const lookupKey =
    plan === ACTIVE_MEMBER_PLAN
      ? (env('STRIPE_ACTIVE_MEMBER_LOOKUP_KEY') ?? DEFAULT_ACTIVE_MEMBER_PRICE_LOOKUP_KEY)
      : (env('STRIPE_ACTIVE_ALUM_LOOKUP_KEY') ?? DEFAULT_PRICE_LOOKUP_KEY);

  const loadQuote = async (): Promise<PriceQuote | null> => {
    const cached = priceCache.get(plan);
    if (!cached || Date.now() - cached.at > 5 * 60_000) {
      const list = await stripe.get<{ data: StripePrice[] }>('/prices', {
        lookup_keys: [lookupKey],
        active: true,
        limit: 1,
      });
      priceCache.set(plan, { at: Date.now(), price: list.data[0] });
    }
    return quoteFromPrice(priceCache.get(plan)?.price, mode === 'test');
  };

  try {
    if (action === 'quote') {
      const quote = await loadQuote();
      if (!quote) return json(503, { error: UNAVAILABLE });
      return json(200, quote);
    }

    // Who may get a link is decided by the database (and rate limited there).
    const { data: prep, error: prepError } = await service.rpc('billing_prepare_session', {
      p_user_id: userId,
      p_kind: action,
      p_plan: plan,
    });
    if (prepError) {
      if (prepError.code && MEMBER_CODES.has(prepError.code))
        return json(400, { error: prepError.message });
      throw new Error('prepare failed: ' + prepError.code);
    }
    const member = prep as {
      user_id: string;
      university_id: string;
      email: string | null;
      name: string | null;
      customer_id: string | null;
    };

    if (action === 'portal') {
      const portal = await stripe.post<{ url: string }>('/billing_portal/sessions', {
        customer: member.customer_id,
        return_url: returnPageUrl(functionUrl, 'portal', appReturn, fallbackReturn),
        configuration: env('STRIPE_PORTAL_CONFIGURATION') || undefined,
      });
      return json(200, { url: portal.url });
    }

    // Checkout. One Stripe customer per member, created here and saved before anything else.
    let customerId = member.customer_id;
    if (!customerId) {
      const created = await stripe.post<{ id: string }>(
        '/customers',
        {
          email: member.email ?? undefined,
          name: member.name ?? undefined,
          metadata: { user_id: userId, university_id: member.university_id },
        },
        // Same key for ten minutes: a double tap makes one customer (the database keeps the first).
        'ga-customer-' + userId + '-' + new Date().toISOString().slice(0, 15),
      );
      const { data: saved, error: saveError } = await service.rpc('billing_save_customer', {
        p_user_id: userId,
        p_customer_id: created.id,
      });
      if (saveError || typeof saved !== 'string') throw new Error('save customer failed');
      customerId = saved;
    }

    // Never sell a second subscription to someone who already has one at Stripe.
    const subs = await stripe.get<{
      data: { status: string; metadata?: Record<string, string> }[];
    }>('/subscriptions', { customer: customerId, status: 'all', limit: 20 });
    if (subs.data.some((s) => OPEN_SUBSCRIPTION.has(s.status) && s.metadata?.ga_plan === plan)) {
      return json(400, {
        error:
          plan === ACTIVE_MEMBER_PLAN
            ? 'You already have an Active Member subscription. Use Manage subscription.'
            : 'You already have an Active Alum membership. Use Manage membership.',
      });
    }

    // F-05: Reuse any still-open Checkout Session for this member & plan so double-taps or
    // concurrent browser tabs cannot create two live subscriptions and double-charge.
    const { data: openCheckout } = await service.rpc('billing_get_open_checkout', {
      p_user_id: userId,
      p_plan: plan,
    });
    if (
      openCheckout &&
      typeof openCheckout === 'object' &&
      typeof (openCheckout as { session_id?: unknown }).session_id === 'string'
    ) {
      const openId = (openCheckout as { session_id: string }).session_id;
      try {
        const existing = await stripe.get<{ id: string; status?: string; url?: string | null }>(
          '/checkout/sessions/' + encodeURIComponent(openId),
        );
        if (existing.status === 'open' && existing.url) {
          return json(200, { url: existing.url });
        }
      } catch {
        // Session expired or unavailable at Stripe; fall through and create a fresh one.
      }
      await service.rpc('billing_clear_open_checkout', { p_user_id: userId, p_plan: plan });
    }

    const quote = await loadQuote();
    if (!quote) return json(503, { error: UNAVAILABLE });
    const metadata = {
      ga_plan: plan,
      user_id: userId,
      university_id: member.university_id,
    };
    const expiresAtSec = Math.floor(Date.now() / 1000) + 31 * 60;
    const session = await stripe.post<{ id: string; url: string }>(
      '/checkout/sessions',
      {
        mode: 'subscription',
        customer: customerId,
        client_reference_id: userId,
        line_items: [{ price: quote.price_id, quantity: 1 }],
        subscription_data: { metadata },
        metadata,
        success_url: returnPageUrl(functionUrl, 'checkout-success', appReturn, fallbackReturn),
        cancel_url: returnPageUrl(functionUrl, 'checkout-canceled', appReturn, fallbackReturn),
        expires_at: expiresAtSec,
        billing_address_collection: 'auto',
      },
      // Deterministic 10-minute idempotency key prevents concurrent double-creation races.
      'ga-checkout-' + userId + '-' + plan + '-' + new Date().toISOString().slice(0, 15),
    );
    await service.rpc('billing_save_open_checkout', {
      p_user_id: userId,
      p_plan: plan,
      p_session_id: session.id,
      p_url: session.url,
      p_expires_at: new Date(expiresAtSec * 1000).toISOString(),
    });
    return json(200, { url: session.url });
  } catch (e) {
    const detail =
      e instanceof StripeError
        ? e.status + ' ' + (e.code ?? '')
        : e instanceof Error
          ? e.message
          : 'error';
    console.error('active-alum-billing: ' + action + ' failed', detail);
    return json(502, { error: UNAVAILABLE });
  }
});
