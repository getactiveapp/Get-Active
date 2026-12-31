/**
 * Google Play Real-time Developer Notifications (RTDN) parser and processor.
 *
 * Always re-reads authoritative subscription state from Google Play Developer API
 * (purchases.subscriptionsv2.get) before mutating database entitlements.
 * Handles renewals, grace period, account hold, pause, cancellation, expiration,
 * refunds/revocations (type 12), and chargebacks idempotently and order-safely.
 */
import type { GooglePlayClient } from './play-api.ts';
import {
  mapSubscriptionV2ToMembership,
  planFromProductId,
  sha256Hex,
  type BillingPlan,
} from './play-api.ts';

export const RTDN_SUBSCRIPTION_NOTIFICATION_TYPES = {
  RECOVERED: 1,
  RENEWED: 2,
  CANCELED: 3,
  PURCHASED: 4,
  ON_HOLD: 5,
  IN_GRACE_PERIOD: 6,
  RESTARTED: 7,
  PRICE_CHANGE_CONFIRMED: 8,
  DEFERRED: 9,
  PAUSED: 10,
  PAUSE_SCHEDULE_CHANGED: 11,
  REVOKED: 12,
  EXPIRED: 13,
  PENDING_PURCHASE_CANCELED: 20,
} as const;

export interface PubSubPushEnvelope {
  message?: {
    data?: string;
    messageId?: string;
    publishTime?: string;
  };
  subscription?: string;
}

export interface DeveloperNotification {
  version?: string;
  packageName?: string;
  eventTimeMillis?: string | number;
  subscriptionNotification?: {
    version?: string;
    notificationType?: number;
    purchaseToken?: string;
    subscriptionId?: string;
  };
  testNotification?: {
    version?: string;
  };
}

export interface RtdnDbAdapter {
  lookupUserForToken(
    tokenHash: string,
    obfuscatedAccountId: string | null,
  ): Promise<{ found: boolean; user_id?: string; plan?: BillingPlan | null }>;
  applySubscription(params: Record<string, unknown>): Promise<string>;
  markAcknowledged(tokenHash: string): Promise<void>;
}

export interface RtdnProcessResult {
  httpStatus: number;
  outcome: string;
}

export function decodePubSubNotification(envelope: PubSubPushEnvelope): {
  messageId: string;
  notification: DeveloperNotification;
} | null {
  const b64 = envelope.message?.data;
  const messageId = envelope.message?.messageId;
  if (!b64 || !messageId) return null;
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const notification = JSON.parse(new TextDecoder().decode(bytes)) as DeveloperNotification;
    return { messageId, notification };
  } catch {
    return null;
  }
}

export async function processRtdnEnvelope(params: {
  envelope: PubSubPushEnvelope;
  expectedPackageName: string;
  play: GooglePlayClient;
  db: RtdnDbAdapter;
  now?: Date;
}): Promise<RtdnProcessResult> {
  const { envelope, expectedPackageName, play, db, now = new Date() } = params;
  const decoded = decodePubSubNotification(envelope);
  if (!decoded) {
    return { httpStatus: 400, outcome: 'invalid_pubsub_envelope' };
  }

  const { messageId, notification } = decoded;
  if (notification.testNotification) {
    return { httpStatus: 200, outcome: 'test_notification' };
  }

  if (notification.packageName && notification.packageName !== expectedPackageName) {
    return { httpStatus: 200, outcome: 'ignored_wrong_package' };
  }

  const subNotif = notification.subscriptionNotification;
  if (!subNotif || !subNotif.purchaseToken || typeof subNotif.notificationType !== 'number') {
    return { httpStatus: 200, outcome: 'ignored_non_subscription' };
  }

  const purchaseToken = subNotif.purchaseToken;
  const notificationType = subNotif.notificationType;
  const eventTimeMs = Number(notification.eventTimeMillis ?? Date.now()) || Date.now();
  const forcedRevocation = notificationType === RTDN_SUBSCRIPTION_NOTIFICATION_TYPES.REVOKED;

  const subV2 = await play.getSubscriptionV2(expectedPackageName, purchaseToken);
  const hintPlan = planFromProductId(subNotif.subscriptionId) ?? undefined;
  const mapped = mapSubscriptionV2ToMembership(subV2, hintPlan, now, forcedRevocation);
  if (!mapped) {
    return { httpStatus: 200, outcome: 'ignored_unknown_product' };
  }

  if (mapped.status === 'pending') {
    return { httpStatus: 200, outcome: 'ignored_pending' };
  }

  const tokenHash = await sha256Hex(purchaseToken);
  const linkedTokenHash = mapped.linkedPurchaseToken
    ? await sha256Hex(mapped.linkedPurchaseToken)
    : null;

  const lookup = await db.lookupUserForToken(tokenHash, mapped.obfuscatedExternalAccountId);
  if (!lookup.found || !lookup.user_id) {
    // User hasn't linked this token yet (or deleted account). Return 200 so Pub/Sub doesn't storm;
    // client verify/restore will still reconcile when the app is active.
    return { httpStatus: 200, outcome: 'ignored_unknown_user' };
  }

  const outcome = await db.applySubscription({
    p_event_id: 'rtdn:' + messageId,
    p_notification_type: notificationType,
    p_event_time_ms: eventTimeMs,
    p_user_id: lookup.user_id,
    p_plan: mapped.plan,
    p_package_name: expectedPackageName,
    p_product_id: mapped.productId,
    p_base_plan_id: mapped.basePlanId,
    p_purchase_token: purchaseToken,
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

  if (outcome === 'applied' && !mapped.acknowledged && mapped.status === 'active') {
    try {
      await play.acknowledgeSubscription(expectedPackageName, mapped.productId, purchaseToken);
      await db.markAcknowledged(tokenHash);
    } catch {
      console.error('play-rtdn: acknowledgeSubscription failed after grant');
    }
  }

  return { httpStatus: 200, outcome };
}
