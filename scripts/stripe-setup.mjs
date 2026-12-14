// One-time Stripe + Supabase setup for paid Active Alum (safe to re-run: it reuses what exists).
//   STRIPE_SECRET_KEY=sk_test_... SUPABASE_ACCESS_TOKEN=... node scripts/stripe-setup.mjs [project-ref]
// Creates (or finds) the Active Alum product, the monthly price (lookup key active_alum_monthly),
// a Customer Portal configuration and the webhook endpoint for the project's stripe-webhook
// function, then stores STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_PORTAL_CONFIGURATION
// as Supabase function secrets. Secrets are never printed. Test keys only unless
// STRIPE_ALLOW_LIVE=true. The price is a placeholder until Jalen picks one: change it by creating
// a new price and moving the lookup key to it (see docs/ACTIVE-ALUM-STRIPE.md).
const key = process.env.STRIPE_SECRET_KEY ?? '';
const token = process.env.SUPABASE_ACCESS_TOKEN ?? '';
const ref = process.argv[2] ?? 'vewkyqyamwawyxflxiln';
const live = key.startsWith('sk_live_');
if (!key.startsWith('sk_test_') && !(live && process.env.STRIPE_ALLOW_LIVE === 'true'))
  throw new Error('STRIPE_SECRET_KEY must be a test key (sk_test_)');
if (!token) throw new Error('Set SUPABASE_ACCESS_TOKEN');
if (ref === 'lqtbkuqvoiiljmnoixei' && !live)
  throw new Error('PROD gets live keys at launch, not test keys');

const VERSION = '2025-03-31.basil';
const LOOKUP = 'active_alum_monthly';
const PLACEHOLDER_CENTS = Number(process.env.ACTIVE_ALUM_PRICE_CENTS ?? 499);
const EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
];

const enc = (params, prefix = '') =>
  Object.entries(params).flatMap(([k, v]) => {
    const name = prefix ? prefix + '[' + k + ']' : k;
    if (v === undefined || v === null) return [];
    if (Array.isArray(v))
      return v.flatMap((x, i) =>
        typeof x === 'object'
          ? enc(x, name + '[' + i + ']')
          : [encodeURIComponent(name + '[' + i + ']') + '=' + encodeURIComponent(x)],
      );
    if (typeof v === 'object') return enc(v, name);
    return [encodeURIComponent(name) + '=' + encodeURIComponent(String(v))];
  });
async function stripe(method, path, params = {}) {
  const q = enc(params).join('&');
  const res = await fetch(
    'https://api.stripe.com/v1' + path + (method === 'GET' && q ? '?' + q : ''),
    {
      method,
      headers: {
        Authorization: 'Bearer ' + key,
        'Stripe-Version': VERSION,
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: method === 'POST' ? q : undefined,
    },
  );
  const body = await res.json();
  if (!res.ok)
    throw new Error(
      'Stripe ' + method + ' ' + path + ' ' + res.status + ': ' + body.error?.message,
    );
  return body;
}

// Product
const products = await stripe('GET', '/products/search', {
  query: "metadata['ga_plan']:'active_alum'",
});
const product =
  products.data[0] ??
  (await stripe('POST', '/products', {
    name: 'Active Alum',
    description:
      'Get Active enhanced alumni membership: post, host events, and see attendance and analytics for your events.',
    metadata: { ga_plan: 'active_alum' },
  }));
console.log('product', product.id, products.data[0] ? '(existing)' : '(created)');

// Price
const prices = await stripe('GET', '/prices', { lookup_keys: [LOOKUP], active: true, limit: 1 });
const price =
  prices.data[0] ??
  (await stripe('POST', '/prices', {
    product: product.id,
    currency: 'usd',
    unit_amount: PLACEHOLDER_CENTS,
    recurring: { interval: 'month' },
    lookup_key: LOOKUP,
    nickname: 'Active Alum monthly (PLACEHOLDER price, not set by Jalen yet)',
    metadata: { ga_plan: 'active_alum', placeholder: 'true' },
  }));
console.log(
  'price',
  price.id,
  price.unit_amount,
  price.currency,
  price.recurring?.interval,
  prices.data[0] ? '(existing)' : '(created)',
);

// Customer Portal
const configs = await stripe('GET', '/billing_portal/configurations', { active: true, limit: 20 });
const portal =
  configs.data.find((c) => c.metadata?.ga_plan === 'active_alum') ??
  (await stripe('POST', '/billing_portal/configurations', {
    business_profile: { headline: 'Get Active: manage your Active Alum membership' },
    features: {
      customer_update: { enabled: false },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: {
        enabled: true,
        mode: 'at_period_end',
        cancellation_reason: {
          enabled: true,
          options: ['too_expensive', 'missing_features', 'unused', 'other'],
        },
      },
      subscription_update: { enabled: false },
    },
    metadata: { ga_plan: 'active_alum' },
  }));
console.log('portal configuration', portal.id);

// Webhook endpoint
const url = 'https://' + ref + '.supabase.co/functions/v1/stripe-webhook';
const hooks = await stripe('GET', '/webhook_endpoints', { limit: 100 });
let hook = hooks.data.find((h) => h.url === url);
let webhookSecret = null;
if (!hook) {
  hook = await stripe('POST', '/webhook_endpoints', {
    url,
    enabled_events: EVENTS,
    api_version: VERSION,
    description: 'Get Active ' + ref + ': Active Alum memberships',
    metadata: { ga_plan: 'active_alum' },
  });
  webhookSecret = hook.secret;
  console.log('webhook', hook.id, '(created)', hook.url);
} else {
  console.log('webhook', hook.id, '(existing; secret already stored)', hook.url);
}

// Supabase function secrets (values never printed)
const secrets = [
  { name: 'STRIPE_SECRET_KEY', value: key },
  { name: 'STRIPE_PORTAL_CONFIGURATION', value: portal.id },
  ...(webhookSecret ? [{ name: 'STRIPE_WEBHOOK_SECRET', value: webhookSecret }] : []),
];
const res = await fetch('https://api.supabase.com/v1/projects/' + ref + '/secrets', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify(secrets),
});
if (!res.ok) throw new Error('Supabase secrets HTTP ' + res.status);
const list = await fetch('https://api.supabase.com/v1/projects/' + ref + '/secrets', {
  headers: { Authorization: 'Bearer ' + token },
});
const names = (await list.json()).map((s) => s.name).filter((n) => n.startsWith('STRIPE_'));
console.log('function secrets set:', names.sort().join(', '));
