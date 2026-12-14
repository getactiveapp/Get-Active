// End-to-end check of paid Active Alum (Stripe TEST MODE) against the DEV Supabase project:
// the active-alum-billing function with each member's own JWT, real Stripe test-mode objects,
// and the real stripe-webhook delivery from Stripe updating DEV.
// Setup and teardown SQL: scripts/e2e-dev-stripe.sql.
//   STRIPE_SECRET_KEY=sk_test_... node --env-file=.env scripts/e2e-dev-stripe.mjs
// At the end it cancels the test subscriptions and deletes the test customers in Stripe.
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const sk = process.env.STRIPE_SECRET_KEY ?? '';
if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY');
if (!url.includes('vewkyqyamwawyxflxiln'))
  throw new Error('Refusing to run against anything but DEV');
if (!sk.startsWith('sk_test_')) throw new Error('STRIPE_SECRET_KEY must be a test key');

const FN = url + '/functions/v1/active-alum-billing';
const WEBHOOK = url + '/functions/v1/stripe-webhook';
const PASSWORD = 'E2eTestPass2026';
const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok: Boolean(ok), label });
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' (' + detail + ')' : ''));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Stripe (test mode) ----------------------------------------------------------------------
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
    'https://api.stripe.com/v1' +
      path +
      ((method === 'GET' || method === 'DELETE') && q ? '?' + q : ''),
    {
      method,
      headers: {
        Authorization: 'Bearer ' + sk,
        'Stripe-Version': '2025-03-31.basil',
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

// --- Members -----------------------------------------------------------------------------------
async function signIn(email) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error('sign-in ' + email + ': ' + error.message);
  return { client, user: data.user, token: data.session.access_token };
}
async function billing(who, body) {
  const res = await fetch(FN, {
    method: 'POST',
    headers: {
      apikey: key,
      'Content-Type': 'application/json',
      ...(who ? { Authorization: 'Bearer ' + who.token } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const memberships = async (who) =>
  (
    await who.client
      .from('alumni_memberships')
      .select('*')
      .eq('user_id', who.user.id)
      .order('created_at', { ascending: false })
  ).data ?? [];
const accountType = async (who) =>
  (await who.client.from('profiles').select('account_type').eq('id', who.user.id).single()).data
    ?.account_type;
const notified = async (who, title) =>
  (
    (await who.client.from('notifications').select('title').eq('user_id', who.user.id)).data ?? []
  ).some((n) => n.title === title);
/** Waits for Stripe's webhook to reach DEV. */
async function until(label, fn, timeoutMs = 60_000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return { ok: true, ms: Date.now() - start };
    if (Date.now() - start > timeoutMs) return { ok: false, ms: Date.now() - start };
    await sleep(2000);
  }
}
const subRow = async (who, subId) => (await memberships(who)).find((m) => m.provider_ref === subId);

const al = await signIn('e2e-stripe-al@example.com');
const bea = await signIn('e2e-stripe-bea@example.com');
const pat = await signIn('e2e-stripe-pat@example.com');
const sam = await signIn('e2e-stripe-sam.csu@centralstate.edu');
const dean = await signIn('e2e-stripe-dean@centralstate.edu');
const customers = new Set();
const startedAt = Math.floor(Date.now() / 1000) - 5;
const mine = (list, who) =>
  list.data.filter((s) => s.client_reference_id === who.user.id && s.created >= startedAt);

try {
  // --- Who may buy (backend RBAC) ---
  let r = await billing(null, { action: 'quote' });
  check(r.status === 401, 'Signed-out visitors get no price or checkout', String(r.status));
  r = await billing(sam, { action: 'checkout', return_url: 'getactive-dev://alumni/active-alum' });
  check(
    r.status === 400 && /only for alumni/.test(r.body.error),
    'Students can’t buy Active Alum',
    r.body.error,
  );
  r = await billing(dean, { action: 'checkout' });
  check(
    r.status === 400 && /only for alumni/.test(r.body.error),
    'Staff / admins can’t buy Active Alum',
    r.body.error,
  );
  r = await billing(pat, { action: 'checkout' });
  check(
    r.status === 400 && /verified/.test(r.body.error),
    'Unverified alumni can’t buy Active Alum',
    r.body.error,
  );
  r = await billing(al, { action: 'portal' });
  check(r.status === 400, 'No Customer Portal before paying', r.body.error);
  r = await billing(al, { action: 'refund' });
  check(r.status === 400, 'Unknown actions are refused');

  r = await billing(al, { action: 'quote' });
  check(
    r.status === 200 &&
      r.body.amount === 499 &&
      r.body.currency === 'usd' &&
      r.body.interval === 'month' &&
      r.body.test_mode === true,
    'The price comes from Stripe (placeholder $4.99 / month, test mode)',
    JSON.stringify(r.body),
  );

  // --- Real Checkout Session ---
  r = await billing(al, { action: 'checkout', return_url: 'getactive-dev://alumni/active-alum' });
  check(
    r.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(r.body.url ?? ''),
    'Alumni get a Stripe Checkout link',
  );
  const sessions = await stripe('GET', '/checkout/sessions', { limit: 5 });
  const session = mine(sessions, al)[0];
  check(
    session &&
      session.mode === 'subscription' &&
      session.status === 'open' &&
      session.metadata?.ga_plan === 'active_alum',
    'The Checkout Session is a subscription for this member',
  );
  const customerId = session?.customer;
  if (customerId) customers.add(customerId);
  const cust = customerId ? await stripe('GET', '/customers/' + customerId) : null;
  check(
    cust?.metadata?.user_id === al.user.id && cust?.email === 'e2e-stripe-al@example.com',
    'The Stripe customer was created server-side for this member',
  );
  check(
    session?.success_url?.startsWith(FN + '?return=checkout-success'),
    'Checkout returns through the https bounce page',
  );
  const bounce = await fetch(session.success_url, { redirect: 'manual' });
  check(
    bounce.status === 302 &&
      bounce.headers.get('location') ===
        'getactive-dev://alumni/active-alum?billing=checkout-success',
    'The bounce page sends the browser back into the app',
    bounce.headers.get('location') ?? String(bounce.status),
  );
  r = await billing(al, { action: 'checkout', return_url: 'getactive-dev://alumni/active-alum' });
  const sessions2 = await stripe('GET', '/checkout/sessions', { limit: 5 });
  check(
    mine(sessions2, al).length === 2 && mine(sessions2, al).every((s) => s.customer === customerId),
    'A second checkout reuses the same Stripe customer',
  );
  for (const s of sessions2.data.filter(
    (x) => x.client_reference_id === al.user.id && x.status === 'open',
  ))
    await stripe('POST', '/checkout/sessions/' + s.id + '/expire');

  // --- Pay (test card pm_card_visa), the way Checkout would create the subscription ---
  const pm = await stripe('POST', '/payment_methods/pm_card_visa/attach', { customer: customerId });
  await stripe('POST', '/customers/' + customerId, {
    invoice_settings: { default_payment_method: pm.id },
  });
  const price = (await stripe('GET', '/prices', { lookup_keys: ['active_alum_monthly'], limit: 1 }))
    .data[0];
  const sub = await stripe('POST', '/subscriptions', {
    customer: customerId,
    items: [{ price: price.id }],
    metadata: { ga_plan: 'active_alum', user_id: al.user.id },
  });
  check(
    sub.status === 'active',
    'Stripe charged the test card and the subscription is active',
    sub.status,
  );
  let w = await until('active', async () => (await subRow(al, sub.id))?.status === 'active');
  check(w.ok, 'Stripe’s signed webhook made the DEV membership active', w.ms + ' ms');
  w = await until('active_alum', async () => (await accountType(al)) === 'active_alum');
  check(w.ok, 'The account became Active Alum (backend state)');
  let row = await subRow(al, sub.id);
  const periodEnd = sub.items.data[0].current_period_end * 1000;
  check(
    row &&
      new Date(row.current_period_end).getTime() === periodEnd &&
      new Date(row.ends_at).getTime() === periodEnd + 3 * 86400_000,
    'Period end recorded; access runs to period end + 3-day renewal grace',
  );
  check(
    row?.source === 'stripe' && !row.cancel_at_period_end,
    'Membership source is stripe, renewing',
  );
  check(await notified(al, "You're now an Active Alum"), 'Al was told he is an Active Alum');

  r = await billing(al, { action: 'checkout' });
  check(
    r.status === 400 && /already/.test(r.body.error),
    'An Active Alum can’t buy a second membership',
    r.body.error,
  );
  r = await billing(al, { action: 'portal', return_url: 'getactive-dev://alumni/active-alum' });
  check(
    r.status === 200 && /^https:\/\/billing\.stripe\.com\//.test(r.body.url ?? ''),
    'Manage membership opens the Stripe Customer Portal',
  );

  const end = await dean.client.rpc('admin_set_active_alum', {
    p_user_id: al.user.id,
    p_active: false,
    p_ends_at: null,
    p_reason: 'e2e',
  });
  check(
    end.error && /paid/.test(end.error.message),
    'University Admins still can’t end a paid membership',
    end.error?.message,
  );
  const write = await al.client
    .from('alumni_memberships')
    .update({ status: 'active', ends_at: null })
    .eq('user_id', al.user.id)
    .select();
  check(
    Boolean(write.error) || (write.data ?? []).length === 0,
    'Members can’t change their own membership (RLS)',
  );
  const del = await al.client.rpc('delete_my_account');
  check(
    del.error && /Cancel your Active Alum/.test(del.error.message),
    'Account deletion asks to cancel a renewing membership first',
  );

  // --- Cancel at period end (what the Customer Portal does) and resume ---
  await stripe('POST', '/subscriptions/' + sub.id, { cancel_at_period_end: true });
  w = await until(
    'canceling',
    async () => (await subRow(al, sub.id))?.cancel_at_period_end === true,
  );
  row = await subRow(al, sub.id);
  check(
    w.ok && row.status === 'active' && new Date(row.ends_at).getTime() === periodEnd,
    'Canceled at period end: stays Active Alum until the period end',
    w.ms + ' ms',
  );
  check((await accountType(al)) === 'active_alum', 'Still Active Alum while canceling');
  check(
    await notified(al, "Your Active Alum membership won't renew"),
    'Al was told it won’t renew',
  );
  await stripe('POST', '/subscriptions/' + sub.id, { cancel_at_period_end: false });
  w = await until(
    'resumed',
    async () => (await subRow(al, sub.id))?.cancel_at_period_end === false,
  );
  check(w.ok, 'Renewal turned back on', w.ms + ' ms');

  // --- Cancel now ---
  await stripe('DELETE', '/subscriptions/' + sub.id);
  w = await until('canceled', async () => (await subRow(al, sub.id))?.status === 'canceled');
  check(w.ok, 'Subscription deleted at Stripe: membership canceled on DEV', w.ms + ' ms');
  w = await until('alumni', async () => (await accountType(al)) === 'alumni');
  check(w.ok, 'Al is a regular Alumni account again');
  check(
    await notified(al, 'Your Active Alum membership ended'),
    'Al was told the membership ended',
  );
  r = await billing(al, { action: 'quote' });
  check(r.status === 200, 'Ended members can see the price to join again');

  // --- Payment failure (pm_card_chargeCustomerFail) and recovery ---
  r = await billing(bea, { action: 'checkout', return_url: 'getactive://alumni/active-alum' });
  check(r.status === 200, 'Bea gets a checkout link');
  const beaSession = mine(await stripe('GET', '/checkout/sessions', { limit: 5 }), bea)[0];
  const beaCustomer = beaSession.customer;
  customers.add(beaCustomer);
  await stripe('POST', '/checkout/sessions/' + beaSession.id + '/expire');
  const beaPm = await stripe('POST', '/payment_methods/pm_card_visa/attach', {
    customer: beaCustomer,
  });
  await stripe('POST', '/customers/' + beaCustomer, {
    invoice_settings: { default_payment_method: beaPm.id },
  });
  const beaSub = await stripe('POST', '/subscriptions', {
    customer: beaCustomer,
    items: [{ price: price.id }],
    metadata: { ga_plan: 'active_alum', user_id: bea.user.id },
  });
  w = await until('bea active', async () => (await accountType(bea)) === 'active_alum');
  check(w.ok, 'Bea paid and is Active Alum', w.ms + ' ms');
  const failPm = await stripe('POST', '/payment_methods/pm_card_chargeCustomerFail/attach', {
    customer: beaCustomer,
  });
  await stripe('POST', '/customers/' + beaCustomer, {
    invoice_settings: { default_payment_method: failPm.id },
  });
  const renewed = await stripe('POST', '/subscriptions/' + beaSub.id, {
    billing_cycle_anchor: 'now',
    proration_behavior: 'none',
    default_payment_method: failPm.id,
  });
  check(renewed.status === 'past_due', 'The renewal charge was declined at Stripe', renewed.status);
  w = await until('past_due', async () => (await subRow(bea, beaSub.id))?.status === 'past_due');
  check(w.ok, 'invoice.payment_failed made the DEV membership past due', w.ms + ' ms');
  w = await until('bea alumni', async () => (await accountType(bea)) === 'alumni');
  check(w.ok, 'Past due does not keep Active Alum (Phase 11 decision 3)');
  check(
    await notified(bea, "Your Active Alum payment didn't go through"),
    'Bea was told to update her payment method',
  );
  r = await billing(bea, { action: 'checkout' });
  check(
    r.status === 400 && /payment method/.test(r.body.error),
    'Past-due members are sent to fix payment, not to buy again',
    r.body.error,
  );
  r = await billing(bea, { action: 'portal', return_url: 'getactive://alumni/active-alum' });
  check(
    r.status === 200 && /billing\.stripe\.com/.test(r.body.url ?? ''),
    'Past-due members can open Manage membership',
  );
  const goodPm = await stripe('POST', '/payment_methods/pm_card_visa/attach', {
    customer: beaCustomer,
  });
  await stripe('POST', '/subscriptions/' + beaSub.id, { default_payment_method: goodPm.id });
  await stripe('POST', '/invoices/' + renewed.latest_invoice + '/pay', {
    payment_method: goodPm.id,
  });
  w = await until(
    'recovered',
    async () =>
      (await subRow(bea, beaSub.id))?.status === 'active' &&
      (await accountType(bea)) === 'active_alum',
  );
  check(w.ok, 'Paying the open invoice brings Active Alum back', w.ms + ' ms');

  // --- Webhook signature failures (nothing changes) ---
  const forged = JSON.stringify({
    id: 'evt_ForgedE2E0001',
    type: 'customer.subscription.deleted',
    livemode: false,
    data: { object: { id: beaSub.id } },
  });
  let h = await fetch(WEBHOOK, {
    method: 'POST',
    body: forged,
    headers: { 'Content-Type': 'application/json' },
  });
  check(h.status === 400, 'Webhook without a signature is rejected', String(h.status));
  const t = Math.floor(Date.now() / 1000);
  h = await fetch(WEBHOOK, {
    method: 'POST',
    body: forged,
    headers: { 'Stripe-Signature': 't=' + t + ',v1=' + 'ab'.repeat(32) },
  });
  check(h.status === 400, 'Webhook with a forged signature is rejected', String(h.status));
  await sleep(3000);
  check(
    (await subRow(bea, beaSub.id))?.status === 'active' &&
      (await accountType(bea)) === 'active_alum',
    'Forged events changed nothing',
  );
} finally {
  // --- Stripe cleanup: cancel test subscriptions, delete test customers ---
  for (const c of customers) {
    const subs = await stripe('GET', '/subscriptions', { customer: c, status: 'all', limit: 20 });
    for (const s of subs.data)
      if (s.status !== 'canceled' && s.status !== 'incomplete_expired')
        await stripe('DELETE', '/subscriptions/' + s.id);
    await stripe('DELETE', '/customers/' + c);
  }
  console.log(
    'Stripe cleanup: ' + customers.size + ' test customers deleted (subscriptions canceled first)',
  );
}

const failed = results.filter((x) => !x.ok);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
if (failed.length) process.exit(1);
