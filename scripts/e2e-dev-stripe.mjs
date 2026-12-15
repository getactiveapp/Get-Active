// End-to-end check of paid Active Alum and paid Active Member (Stripe TEST MODE) against the DEV Supabase project:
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
      r.body.amount === 799 &&
      r.body.currency === 'usd' &&
      r.body.interval === 'month' &&
      r.body.test_mode === true,
    'The Active Alum price comes from Stripe ($7.99 / month, test mode)',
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

  // ======================= Paid Active Member (approved students) =======================
  const mo = await signIn('e2e-stripe-mo.csu@centralstate.edu');
  const nia = await signIn('e2e-stripe-nia.csu@centralstate.edu');
  const csuId = (
    await dean.client.from('profiles').select('university_id').eq('id', dean.user.id).single()
  ).data.university_id;
  const perms = async (who) =>
    ((await who.client.rpc('my_permissions')).data ?? []).map((p) => p.permission);
  const amStatus = async (who) => (await who.client.rpc('my_active_member_status')).data;
  const amRows = async (who) =>
    (
      await who.client
        .from('active_member_memberships')
        .select('*')
        .eq('user_id', who.user.id)
        .order('created_at', { ascending: false })
    ).data ?? [];
  const amRow = async (who, subId) => (await amRows(who)).find((m) => m.provider_ref === subId);
  const memberReturn = 'getactive-dev://active-member';
  const memberSessions = async (who) =>
    mine(await stripe('GET', '/checkout/sessions', { limit: 10 }), who);

  r = await billing(mo, { action: 'quote', plan: 'active_member' });
  check(
    r.status === 200 &&
      r.body.amount === 499 &&
      r.body.interval === 'month' &&
      r.body.test_mode === true,
    'The Active Member price comes from Stripe ($4.99 / month, test mode)',
    JSON.stringify(r.body),
  );
  r = await billing(mo, { action: 'quote', plan: 'premium' });
  check(r.status === 400, 'Unknown plans are refused');
  r = await billing(mo, { action: 'checkout', plan: 'active_member', return_url: memberReturn });
  check(
    r.status === 400 && /approved first/.test(r.body.error),
    'A student can’t check out for Active Member before approval',
    r.body.error,
  );
  r = await billing(nia, { action: 'checkout', plan: 'active_member', return_url: memberReturn });
  check(
    r.status === 400 && /approved first/.test(r.body.error),
    'Another unapproved student can’t check out either',
  );

  // Apply and approve through the Phase 6 flow.
  for (const [who, org] of [
    [mo, 'E2E Step Team'],
    [nia, 'E2E Chess Club'],
  ]) {
    const { error } = await who.client.from('active_member_applications').insert({
      applicant_id: who.user.id,
      university_id: csuId,
      organization_name: org,
      organization_category: 'Student club',
      applicant_role_title: 'President',
      description: 'End-to-end test application, deleted after the run.',
    });
    check(
      !error,
      who === mo ? 'Mo applies for Active Member' : 'Nia applies for Active Member',
      error?.message,
    );
  }
  const queue = (await dean.client.rpc('list_pending_active_member_applications')).data ?? [];
  for (const who of [mo, nia]) {
    const app = queue.find((a) => a.applicant_id === who.user.id);
    const { error } = await dean.client.rpc('review_active_member_application', {
      p_application_id: app?.application_id,
      p_approve: true,
      p_notes: 'E2E',
    });
    check(
      !error && Boolean(app),
      (who === mo ? 'Mo' : 'Nia') + ' is approved by the University Admin',
      error?.message,
    );
  }
  check(
    (await accountType(mo)) === 'active_member',
    'Approval makes Mo an Active Member account (Phase 6, unchanged)',
  );
  let p = await perms(mo);
  check(
    !p.includes('posts.create') &&
      !p.includes('events.create') &&
      !p.includes('organizations.manage_own'),
    'Approved but unpaid: no Active Member creator permissions (backend)',
    p.join(','),
  );
  let st = await amStatus(mo);
  check(
    st?.approved === true && st?.active === false,
    'Status for the app: approved, not active (subscribe to activate)',
  );
  const post = await mo.client
    .from('posts')
    .insert({ university_id: csuId, author_id: mo.user.id, body: 'E2E unpaid post' })
    .select();
  check(Boolean(post.error), 'Approved but unpaid: posting is refused by RLS', post.error?.code);
  r = await billing(al, { action: 'checkout', plan: 'active_member' });
  check(
    r.status === 400 && /only for students/.test(r.body.error),
    'Alumni can’t buy Active Member',
    r.body.error,
  );
  r = await billing(mo, { action: 'checkout', return_url: 'getactive-dev://alumni/active-alum' });
  check(
    r.status === 400 && /only for alumni/.test(r.body.error),
    'Approved students still can’t buy Active Alum',
    r.body.error,
  );

  // Checkout for Active Member.
  r = await billing(mo, { action: 'checkout', plan: 'active_member', return_url: memberReturn });
  check(
    r.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(r.body.url ?? ''),
    'Approved Mo gets a Stripe Checkout link for Active Member',
    r.body.error,
  );
  const moSession = (await memberSessions(mo))[0];
  check(
    moSession &&
      moSession.mode === 'subscription' &&
      moSession.metadata?.ga_plan === 'active_member',
    'The Checkout Session is an Active Member subscription for Mo',
  );
  const moCustomer = moSession?.customer;
  if (moCustomer) customers.add(moCustomer);
  const items = moSession
    ? (await stripe('GET', '/checkout/sessions/' + moSession.id + '/line_items')).data
    : [];
  check(
    items[0]?.price?.unit_amount === 499 && items[0]?.price?.lookup_key === 'active_member_monthly',
    'Checkout charges the $4.99 Active Member price',
    JSON.stringify(items[0]?.price?.unit_amount),
  );
  check(
    moSession?.success_url?.includes('to=getactive-dev%3A%2F%2Factive-member'),
    'Checkout returns to the Active Member screen',
  );
  const moBounce = await fetch(moSession.success_url, { redirect: 'manual' });
  check(
    moBounce.status === 302 &&
      moBounce.headers.get('location') === 'getactive-dev://active-member?billing=checkout-success',
    'The bounce page sends the browser back to the Active Member screen',
    moBounce.headers.get('location') ?? String(moBounce.status),
  );
  for (const s of await memberSessions(mo))
    if (s.status === 'open') await stripe('POST', '/checkout/sessions/' + s.id + '/expire');

  // Pay with the test card, the way Checkout would create the subscription.
  const moPm = await stripe('POST', '/payment_methods/pm_card_visa/attach', {
    customer: moCustomer,
  });
  await stripe('POST', '/customers/' + moCustomer, {
    invoice_settings: { default_payment_method: moPm.id },
  });
  const memberPrice = (
    await stripe('GET', '/prices', { lookup_keys: ['active_member_monthly'], limit: 1 })
  ).data[0];
  const moSub = await stripe('POST', '/subscriptions', {
    customer: moCustomer,
    items: [{ price: memberPrice.id }],
    metadata: { ga_plan: 'active_member', user_id: mo.user.id },
  });
  check(
    moSub.status === 'active' && moSub.items.data[0].price.unit_amount === 499,
    'Stripe charged $4.99 and the subscription is active',
  );
  w = await until('mo active', async () => (await amRow(mo, moSub.id))?.status === 'active');
  check(
    w.ok,
    'Stripe’s signed webhook made the DEV Active Member subscription active',
    w.ms + ' ms',
  );
  p = await perms(mo);
  check(
    p.includes('posts.create') &&
      p.includes('events.create') &&
      p.includes('organizations.manage_own'),
    'Approved and paid: Active Member creator permissions are on',
    p.join(','),
  );
  st = await amStatus(mo);
  check(st?.active === true, 'Status for the app: active');
  let mrow = await amRow(mo, moSub.id);
  const moPeriodEnd = moSub.items.data[0].current_period_end * 1000;
  check(
    mrow &&
      new Date(mrow.current_period_end).getTime() === moPeriodEnd &&
      new Date(mrow.ends_at).getTime() === moPeriodEnd + 3 * 86400_000,
    'Period end recorded; access runs to period end + 3-day renewal grace',
  );
  check(
    await notified(mo, 'Your Active Member subscription is on'),
    'Mo was told the subscription is on',
  );
  check(
    (await amRows(al)).length === 0 && (await memberships(mo)).length === 0,
    'Plans stay separate: no Active Alum rows for Mo',
  );
  const post2 = await mo.client
    .from('posts')
    .insert({ university_id: csuId, author_id: mo.user.id, body: 'E2E paid post' })
    .select();
  check(
    !post2.error && post2.data?.length === 1,
    'Approved and paid: posting works',
    post2.error?.message,
  );
  r = await billing(mo, { action: 'checkout', plan: 'active_member' });
  check(
    r.status === 400 && /already/.test(r.body.error),
    'An active member can’t buy a second subscription',
    r.body.error,
  );
  r = await billing(mo, { action: 'portal', plan: 'active_member', return_url: memberReturn });
  check(
    r.status === 200 && /^https:\/\/billing\.stripe\.com\//.test(r.body.url ?? ''),
    'Manage subscription opens the Stripe Customer Portal',
    r.body.error,
  );
  const mw = await mo.client
    .from('active_member_memberships')
    .update({ status: 'active', ends_at: null })
    .eq('user_id', mo.user.id)
    .select();
  check(
    Boolean(mw.error) || (mw.data ?? []).length === 0,
    'Members can’t change their own subscription (RLS)',
  );
  const md = await mo.client.rpc('delete_my_account');
  check(
    md.error && /Cancel your Active Member subscription/.test(md.error.message),
    'Account deletion asks to cancel a renewing subscription first',
  );

  // Cancel at period end and resume.
  await stripe('POST', '/subscriptions/' + moSub.id, { cancel_at_period_end: true });
  w = await until(
    'mo canceling',
    async () => (await amRow(mo, moSub.id))?.cancel_at_period_end === true,
  );
  mrow = await amRow(mo, moSub.id);
  check(
    w.ok && mrow.status === 'active' && new Date(mrow.ends_at).getTime() === moPeriodEnd,
    'Canceled at period end: creator tools stay on until the period end',
    w.ms + ' ms',
  );
  check((await perms(mo)).includes('posts.create'), 'Still a creator while canceling');
  check(
    await notified(mo, "Your Active Member subscription won't renew"),
    'Mo was told it won’t renew',
  );
  await stripe('POST', '/subscriptions/' + moSub.id, { cancel_at_period_end: false });
  w = await until(
    'mo resumed',
    async () => (await amRow(mo, moSub.id))?.cancel_at_period_end === false,
  );
  check(w.ok, 'Renewal turned back on', w.ms + ' ms');

  // Cancel now.
  await stripe('DELETE', '/subscriptions/' + moSub.id);
  w = await until('mo canceled', async () => (await amRow(mo, moSub.id))?.status === 'canceled');
  check(
    w.ok,
    'Subscription deleted at Stripe: Active Member subscription canceled on DEV',
    w.ms + ' ms',
  );
  w = await until('mo unpaid', async () => !(await perms(mo)).includes('posts.create'));
  check(w.ok, 'Creator permissions turn off when the subscription ends');
  check(
    (await accountType(mo)) === 'active_member',
    'The approval stays after the subscription ends',
  );
  check(
    await notified(mo, 'Your Active Member subscription ended'),
    'Mo was told the subscription ended',
  );

  // Payment failure and recovery (Nia).
  r = await billing(nia, { action: 'checkout', plan: 'active_member', return_url: memberReturn });
  check(r.status === 200, 'Approved Nia gets a checkout link', r.body.error);
  const niaSession = (await memberSessions(nia))[0];
  const niaCustomer = niaSession.customer;
  customers.add(niaCustomer);
  await stripe('POST', '/checkout/sessions/' + niaSession.id + '/expire');
  const niaPm = await stripe('POST', '/payment_methods/pm_card_visa/attach', {
    customer: niaCustomer,
  });
  await stripe('POST', '/customers/' + niaCustomer, {
    invoice_settings: { default_payment_method: niaPm.id },
  });
  const niaSub = await stripe('POST', '/subscriptions', {
    customer: niaCustomer,
    items: [{ price: memberPrice.id }],
    metadata: { ga_plan: 'active_member', user_id: nia.user.id },
  });
  w = await until('nia active', async () => (await perms(nia)).includes('posts.create'));
  check(w.ok, 'Nia paid and her creator tools are on', w.ms + ' ms');
  const niaFail = await stripe('POST', '/payment_methods/pm_card_chargeCustomerFail/attach', {
    customer: niaCustomer,
  });
  await stripe('POST', '/customers/' + niaCustomer, {
    invoice_settings: { default_payment_method: niaFail.id },
  });
  const niaRenewed = await stripe('POST', '/subscriptions/' + niaSub.id, {
    billing_cycle_anchor: 'now',
    proration_behavior: 'none',
    default_payment_method: niaFail.id,
  });
  check(
    niaRenewed.status === 'past_due',
    'Nia’s renewal charge was declined at Stripe',
    niaRenewed.status,
  );
  w = await until('nia past_due', async () => (await amRow(nia, niaSub.id))?.status === 'past_due');
  check(
    w.ok,
    'invoice.payment_failed made the DEV Active Member subscription past due',
    w.ms + ' ms',
  );
  check(!(await perms(nia)).includes('posts.create'), 'Past due pauses the creator tools');
  check(
    await notified(nia, "Your Active Member payment didn't go through"),
    'Nia was told to update her payment method',
  );
  r = await billing(nia, { action: 'checkout', plan: 'active_member' });
  check(
    r.status === 400 && /payment method/.test(r.body.error),
    'Past-due members are sent to fix payment, not to buy again',
    r.body.error,
  );
  r = await billing(nia, { action: 'portal', plan: 'active_member', return_url: memberReturn });
  check(
    r.status === 200 && /billing\.stripe\.com/.test(r.body.url ?? ''),
    'Past-due members can open Manage subscription',
  );
  const niaGood = await stripe('POST', '/payment_methods/pm_card_visa/attach', {
    customer: niaCustomer,
  });
  await stripe('POST', '/subscriptions/' + niaSub.id, { default_payment_method: niaGood.id });
  await stripe('POST', '/invoices/' + niaRenewed.latest_invoice + '/pay', {
    payment_method: niaGood.id,
  });
  w = await until(
    'nia recovered',
    async () =>
      (await amRow(nia, niaSub.id))?.status === 'active' &&
      (await perms(nia)).includes('posts.create'),
  );
  check(w.ok, 'Paying the open invoice turns the creator tools back on', w.ms + ' ms');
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
