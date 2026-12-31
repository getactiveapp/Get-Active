/**
 * Pure Google Play Billing v2 subscription mapping, product catalog, and hashing helpers.
 * Used by both play-billing and play-rtdn Edge Functions and covered by Jest unit tests.
 */

export type BillingPlan = 'active_alum' | 'active_member';

export interface PlayProductSpec {
  plan: BillingPlan;
  productId: string;
  basePlanId: string;
}

export const DEFAULT_PLAY_PACKAGE_NAME = 'com.getactive.app';

export const PLAY_PRODUCTS: Record<BillingPlan, PlayProductSpec> = {
  active_member: {
    plan: 'active_member',
    productId: 'get_active_member_monthly',
    basePlanId: 'monthly',
  },
  active_alum: {
    plan: 'active_alum',
    productId: 'get_active_alum_monthly',
    basePlanId: 'monthly',
  },
};

export function planFromProductId(productId: string | null | undefined): BillingPlan | null {
  if (!productId) return null;
  if (productId === PLAY_PRODUCTS.active_member.productId) return 'active_member';
  if (productId === PLAY_PRODUCTS.active_alum.productId) return 'active_alum';
  return null;
}

export function isBillingPlan(value: unknown): value is BillingPlan {
  return value === 'active_alum' || value === 'active_member';
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Deterministic 64-char hex obfuscatedExternalAccountId for Google Play Billing.
 * Google Play enforces a max length of 64 characters for obfuscatedAccountId.
 */
export async function computeObfuscatedAccountId(userId: string): Promise<string> {
  return sha256Hex('ga-play:' + userId);
}

/** Subset of Google Play Developer API SubscriptionPurchaseV2 response we use. */
export interface SubscriptionPurchaseV2 {
  kind?: string;
  regionCode?: string;
  startTime?: string;
  subscriptionState?:
    | 'SUBSCRIPTION_STATE_UNSPECIFIED'
    | 'SUBSCRIPTION_STATE_PENDING'
    | 'SUBSCRIPTION_STATE_ACTIVE'
    | 'SUBSCRIPTION_STATE_PAUSED'
    | 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
    | 'SUBSCRIPTION_STATE_ON_HOLD'
    | 'SUBSCRIPTION_STATE_CANCELED'
    | 'SUBSCRIPTION_STATE_EXPIRED'
    | 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED'
    | string;
  linkedPurchaseToken?: string;
  acknowledgementState?:
    | 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED'
    | 'ACKNOWLEDGEMENT_STATE_PENDING'
    | 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
    | string;
  latestOrderId?: string;
  externalAccountIdentifiers?: {
    externalAccountId?: string;
    obfuscatedExternalAccountId?: string;
    obfuscatedExternalProfileId?: string;
  };
  canceledStateContext?: {
    userInitiatedCancellation?: { cancelTime?: string };
    systemInitiatedCancellation?: Record<string, unknown>;
    developerInitiatedCancellation?: Record<string, unknown>;
    replacementCancellation?: Record<string, unknown>;
  };
  lineItems?: Array<{
    productId?: string;
    expiryTime?: string;
    autoRenewingPlan?: {
      autoRenewEnabled?: boolean;
    };
    offerDetails?: {
      basePlanId?: string;
      offerId?: string;
    };
  }>;
}

export type MappedMembershipStatus = 'active' | 'past_due' | 'canceled' | 'expired';

export interface MappedPlaySubscription {
  plan: BillingPlan;
  productId: string;
  basePlanId: string | null;
  subscriptionState: string;
  status: MappedMembershipStatus | 'pending';
  startsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  acknowledged: boolean;
  latestOrderId: string | null;
  linkedPurchaseToken: string | null;
  obfuscatedExternalAccountId: string | null;
  endReason: string | null;
}

/**
 * Map a Google Play purchases.subscriptionsv2.get response into our membership state.
 * Fails closed (returns null) if the subscription doesn't contain a recognized product
 * or doesn't match the expected plan.
 */
export function mapSubscriptionV2ToMembership(
  sub: SubscriptionPurchaseV2,
  expectedPlan?: BillingPlan,
  now: Date = new Date(),
  forcedRevocation = false,
): MappedPlaySubscription | null {
  const items = Array.isArray(sub.lineItems) ? sub.lineItems : [];
  const matched = items.find((item) => {
    const plan = planFromProductId(item.productId);
    if (!plan) return false;
    return expectedPlan ? plan === expectedPlan : true;
  });
  if (!matched || !matched.productId) return null;

  const plan = planFromProductId(matched.productId);
  if (!plan) return null;

  const state = sub.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED';
  const expiryIso = matched.expiryTime ?? null;
  const expiryDate = expiryIso ? new Date(expiryIso) : null;
  const expiryInFuture =
    expiryDate !== null && !Number.isNaN(expiryDate.getTime()) && expiryDate > now;
  const autoRenew = matched.autoRenewingPlan?.autoRenewEnabled ?? false;

  let status: MappedMembershipStatus | 'pending';
  let cancelAtPeriodEnd = false;
  let endReason: string | null = null;

  if (forcedRevocation) {
    status = 'canceled';
    cancelAtPeriodEnd = true;
    endReason = 'google_play_revoked';
  } else {
    switch (state) {
      case 'SUBSCRIPTION_STATE_PENDING':
        status = 'pending';
        cancelAtPeriodEnd = false;
        break;
      case 'SUBSCRIPTION_STATE_ACTIVE':
      case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
        status = 'active';
        cancelAtPeriodEnd = !autoRenew;
        break;
      case 'SUBSCRIPTION_STATE_CANCELED':
        // User canceled auto-renew, or system/developer canceled.
        // If expiry is still in the future, access continues until period end (cancel_at_period_end = true).
        if (expiryInFuture) {
          status = 'active';
          cancelAtPeriodEnd = true;
        } else {
          status = 'canceled';
          cancelAtPeriodEnd = true;
          endReason = 'google_play_canceled';
        }
        break;
      case 'SUBSCRIPTION_STATE_ON_HOLD':
      case 'SUBSCRIPTION_STATE_PAUSED':
        // Account hold / pause: entitlement paused until payment recovers (matches Stripe past_due).
        status = 'past_due';
        cancelAtPeriodEnd = false;
        endReason =
          state === 'SUBSCRIPTION_STATE_ON_HOLD' ? 'google_play_on_hold' : 'google_play_paused';
        break;
      case 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED':
        status = 'canceled';
        cancelAtPeriodEnd = true;
        endReason = 'google_play_pending_canceled';
        break;
      case 'SUBSCRIPTION_STATE_EXPIRED':
      default:
        status = 'expired';
        cancelAtPeriodEnd = true;
        endReason = 'google_play_expired';
        break;
    }
  }

  return {
    plan,
    productId: matched.productId,
    basePlanId: matched.offerDetails?.basePlanId ?? PLAY_PRODUCTS[plan].basePlanId,
    subscriptionState: state,
    status,
    startsAt: sub.startTime ?? null,
    currentPeriodEnd: expiryIso,
    cancelAtPeriodEnd,
    acknowledged: sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    latestOrderId: sub.latestOrderId ?? null,
    linkedPurchaseToken: sub.linkedPurchaseToken ?? null,
    obfuscatedExternalAccountId:
      sub.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
    endReason,
  };
}
