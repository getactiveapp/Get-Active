/**
 * Google Play Billing Edge Function (Android subscriptions only).
 *
 * Actions (all require an authenticated Supabase user JWT):
 *   - prepare: checks eligibility, blocks cross-provider duplicates (Stripe/complimentary/Play),
 *              registers obfuscatedExternalAccountId, and returns product/base plan IDs.
 *   - verify:  verifies purchaseToken with Google Play Developer API (purchases.subscriptionsv2.get),
 *              ties it to the authenticated user, grants entitlement server-side, and acknowledges
 *              the purchase ONLY AFTER verification and DB entitlement succeed.
 *   - restore: verifies a list of available Play purchase tokens from the device through the same
 *              server-side verification path.
 *
 * Fails closed: if GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is missing, returns 503 and never grants access.
 */
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  createGooglePlayClient,
  GooglePlayApiError,
  parseServiceAccountJson,
  type GooglePlayClient,
} from './lib/google-play.ts';
import {
  computeObfuscatedAccountId,
  DEFAULT_PLAY_PACKAGE_NAME,
  isBillingPlan,
  mapSubscriptionV2ToMembership,
  PLAY_PRODUCTS,
  sha256Hex,
  type BillingPlan,
} from './lib/mapping.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function rpcStatus(code: string | undefined): number {
  if (code === '42501') return 403;
  if (code === '23505') return 409;
  if (code === '54000') return 429;
  if (code === '22023') return 400;
  return 500;
}

interface VerifyPurchaseResult {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
}

async function verifyAndApplyPurchase(params: {
  admin: SupabaseClient;
  play: GooglePlayClient;
  packageName: string;
  userId: string;
  plan: BillingPlan;
  purchaseToken: string;
}): Promise<VerifyPurchaseResult> {
  const { admin, play, packageName, userId, plan, purchaseToken } = params;
  const trimmedToken = purchaseToken.trim();
  if (trimmedToken.length < 10 || trimmedToken.length > 2048) {
    return { ok: false, status: 400, body: { error: 'Invalid Google Play purchase token.' } };
  }

  let sub;
  try {
    sub = await play.getSubscriptionV2(packageName, trimmedToken);
  } catch (err) {
    const status =
      err instanceof GooglePlayApiError && (err.status === 404 || err.status === 410) ? 404 : 502;
    const message =
      err instanceof GooglePlayApiError
        ? err.message
        : 'Could not verify purchase with Google Play.';
    return { ok: false, status, body: { error: message } };
  }

  const mapped = mapSubscriptionV2ToMembership(sub, plan);
  if (!mapped) {
    return {
      ok: false,
      status: 400,
      body: { error: 'This Google Play purchase does not match the requested plan.' },
    };
  }

  const expectedAccountId = await computeObfuscatedAccountId(userId);
  if (
    mapped.obfuscatedExternalAccountId &&
    mapped.obfuscatedExternalAccountId !== expectedAccountId
  ) {
    return {
      ok: false,
      status: 403,
      body: { error: 'This Google Play subscription belongs to a different Get Active account.' },
    };
  }

  if (mapped.status === 'pending') {
    return {
      ok: true,
      status: 202,
      body: {
        status: 'pending',
        active: false,
        acknowledged: false,
        subscription_state: mapped.subscriptionState,
        message:
          'Your payment is pending with Google Play. Your membership will turn on automatically once Google Play finishes processing it.',
      },
    };
  }

  const tokenHash = await sha256Hex(trimmedToken);
  const linkedTokenHash = mapped.linkedPurchaseToken
    ? await sha256Hex(mapped.linkedPurchaseToken)
    : null;
  const eventTimeMs = Date.now();
  const eventId = 'verify:' + tokenHash.slice(0, 24) + ':' + eventTimeMs;

  const { data: outcome, error: rpcError } = await admin.rpc('play_apply_subscription', {
    p_event_id: eventId,
    p_notification_type: null,
    p_event_time_ms: eventTimeMs,
    p_user_id: userId,
    p_plan: mapped.plan,
    p_package_name: packageName,
    p_product_id: mapped.productId,
    p_base_plan_id: mapped.basePlanId,
    p_purchase_token: trimmedToken,
    p_token_hash: tokenHash,
    p_latest_order_id: mapped.latestOrderId,
    p_linked_token_hash: linkedTokenHash,
    p_subscription_state: mapped.subscriptionState,
    p_status: mapped.status,
    p_starts_at: mapped.startsAt,
    p_current_period_end: mapped.currentPeriodEnd,
    p_cancel_at_period_end: mapped.cancelAtPeriodEnd,
    p_acknowledged: mapped.acknowledged,
    p_end_reason: mapped.endReason,
  });

  if (rpcError) {
    return { ok: false, status: rpcStatus(rpcError.code), body: { error: rpcError.message } };
  }

  if (outcome === 'token_owned_by_another_user') {
    return {
      ok: false,
      status: 403,
      body: {
        error: 'This Google Play subscription is already linked to another Get Active account.',
      },
    };
  }

  if (outcome === 'conflict_other_provider') {
    return {
      ok: false,
      status: 409,
      body: {
        error:
          'You already have an active subscription for this plan through another payment method. Manage that subscription instead of subscribing again.',
      },
    };
  }

  if (outcome === 'ignored_ineligible') {
    return {
      ok: false,
      status: 403,
      body: { error: 'Your account is not eligible for this plan yet.' },
    };
  }

  // Acknowledge ONLY AFTER Google verification AND server-side entitlement grant succeeded.
  let acknowledged = mapped.acknowledged;
  if (!acknowledged && mapped.status === 'active') {
    try {
      await play.acknowledgeSubscription(packageName, mapped.productId, trimmedToken);
      await admin.rpc('play_mark_acknowledged', { p_token_hash: tokenHash });
      acknowledged = true;
    } catch {
      // Do not revoke entitlement if acknowledge transiently fails; RTDN/next restore will retry.
      console.error('play-billing: acknowledgeSubscription failed after grant');
    }
  }

  return {
    ok: true,
    status: 200,
    body: {
      status: mapped.status,
      active: mapped.status === 'active',
      acknowledged,
      current_period_end: mapped.currentPeriodEnd,
      cancel_at_period_end: mapped.cancelAtPeriodEnd,
      subscription_state: mapped.subscriptionState,
      outcome,
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'Server configuration is incomplete.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) return json({ error: 'Sign in to manage your subscription.' }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) {
    return json({ error: 'Sign in to manage your subscription.' }, 401);
  }
  const userId = userData.user.id;

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON request.' }, 400);
  }

  const action = payload.action;
  const packageName = Deno.env.get('GOOGLE_PLAY_PACKAGE_NAME')?.trim() || DEFAULT_PLAY_PACKAGE_NAME;

  if (action === 'prepare') {
    if (!isBillingPlan(payload.plan)) {
      return json({ error: 'Unknown billing plan.' }, 400);
    }
    const accountHash = await computeObfuscatedAccountId(userId);
    const { data, error } = await admin.rpc('play_prepare_purchase', {
      p_user_id: userId,
      p_plan: payload.plan,
      p_account_hash: accountHash,
    });
    if (error) {
      return json({ error: error.message }, rpcStatus(error.code));
    }
    const spec = PLAY_PRODUCTS[payload.plan];
    return json({
      eligible: true,
      plan: spec.plan,
      product_id: spec.productId,
      base_plan_id: spec.basePlanId,
      package_name: packageName,
      obfuscated_account_id: accountHash,
      prepared: data,
    });
  }

  // Verify and Restore require Google Play Developer API credentials. Fail closed if unconfigured.
  const creds = parseServiceAccountJson(Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'));
  if (!creds) {
    return json(
      {
        error:
          'Google Play purchase verification is not configured on the server yet. Your purchase was not verified.',
      },
      503,
    );
  }
  const play = createGooglePlayClient(creds);

  if (action === 'verify') {
    if (!isBillingPlan(payload.plan)) {
      return json({ error: 'Unknown billing plan.' }, 400);
    }
    if (typeof payload.purchase_token !== 'string' || !payload.purchase_token.trim()) {
      return json({ error: 'Missing Google Play purchase token.' }, 400);
    }
    const result = await verifyAndApplyPurchase({
      admin,
      play,
      packageName,
      userId,
      plan: payload.plan,
      purchaseToken: payload.purchase_token,
    });
    return json(result.body, result.status);
  }

  if (action === 'restore') {
    const purchases = Array.isArray(payload.purchases) ? payload.purchases : [];
    if (purchases.length === 0) {
      return json({
        restored: [],
        active: false,
        message: 'No Google Play purchases found to restore.',
      });
    }
    const restored: Array<{ plan: BillingPlan; status: string; active: boolean }> = [];
    const errors: string[] = [];

    for (const item of purchases.slice(0, 10)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (!isBillingPlan(rec.plan) || typeof rec.purchase_token !== 'string') continue;
      const res = await verifyAndApplyPurchase({
        admin,
        play,
        packageName,
        userId,
        plan: rec.plan,
        purchaseToken: rec.purchase_token,
      });
      if (res.ok) {
        restored.push({
          plan: rec.plan,
          status: String(res.body.status ?? 'unknown'),
          active: Boolean(res.body.active),
        });
      } else if (typeof res.body.error === 'string') {
        errors.push(res.body.error);
      }
    }

    const anyActive = restored.some((r) => r.active);
    return json({
      restored,
      active: anyActive,
      errors,
      message: anyActive
        ? 'Your Google Play subscription has been restored.'
        : (errors[0] ?? 'No active Google Play subscription was found for this account.'),
    });
  }

  return json({ error: 'Unknown action.' }, 400);
});
