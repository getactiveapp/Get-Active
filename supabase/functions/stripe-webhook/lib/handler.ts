// What the Stripe webhook does with a verified event. Pure logic with injected dependencies so it
// can be tested without Stripe or a database (src/__tests__/stripe-webhook.test.ts).
//
// The event only says which subscription changed. The current subscription is always read back
// from the Stripe API, so events that arrive late or out of order still write the latest state,
// and nothing in the event body is trusted beyond its id and type. The database applies each event
// id once (public.stripe_apply_subscription), in the same transaction as the membership change.

import {
  ACTIVE_ALUM_PLAN,
  ACTIVE_MEMBER_PLAN,
  idOf,
  StripeError,
  type BillingPlan,
  type StripeSubscription,
} from './stripe.ts';

export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
] as const;

export interface DisputeOrRefundArgs {
  p_event_id: string;
  p_event_type: string;
  p_customer_id: string;
  p_subscription_id: string | null;
  p_reason: string;
}

export interface StripeEvent {
  id: string;
  type: string;
  livemode: boolean;
  data: { object: Record<string, unknown> };
}

export interface ApplyArgs {
  p_event_id: string;
  p_event_type: string;
  p_customer_id: string;
  p_subscription_id: string;
  p_status: string;
  p_started_at: string;
  p_period_end: string | null;
  p_cancel_at_period_end: boolean;
  p_ended_at: string | null;
  p_payment_failed: boolean;
  p_plan: BillingPlan;
}

export interface WebhookDeps {
  getSubscription(id: string): Promise<StripeSubscription>;
  apply(args: ApplyArgs): Promise<string>;
  applyDisputeOrRefund?(args: DisputeOrRefundArgs): Promise<string>;
  clearOpenCheckout?(userId: string, plan: BillingPlan): Promise<void>;
  record(eventId: string, eventType: string, outcome: string): Promise<string>;
  /** Mode of the secret key; events from the other mode are ignored. */
  livemode: boolean;
}

const iso = (seconds: number | null | undefined): string | null =>
  typeof seconds === 'number' && Number.isFinite(seconds)
    ? new Date(seconds * 1000).toISOString()
    : null;

export function isEvent(value: unknown): value is StripeEvent {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const data = v.data as Record<string, unknown> | undefined;
  return (
    typeof v.id === 'string' &&
    /^evt_[A-Za-z0-9]{6,64}$/.test(v.id) &&
    typeof v.type === 'string' &&
    typeof v.livemode === 'boolean' &&
    !!data &&
    typeof data.object === 'object' &&
    data.object !== null
  );
}

/** The subscription an event is about, or null. */
export function subscriptionIdOf(event: StripeEvent): string | null {
  const o = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
      return o.mode === 'subscription'
        ? idOf(o.subscription as string | { id: string } | null)
        : null;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return typeof o.id === 'string' ? o.id : null;
    case 'invoice.payment_failed': {
      const direct = idOf(o.subscription as string | { id: string } | null);
      if (direct) return direct;
      // API 2025-03-31+: invoice.parent.subscription_details.subscription
      const parent = o.parent as { subscription_details?: { subscription?: unknown } } | null;
      return idOf(parent?.subscription_details?.subscription as string | { id: string } | null);
    }
    default:
      return null;
  }
}

function hasPlan(sub: StripeSubscription, plan: string): boolean {
  if (sub.metadata?.ga_plan === plan) return true;
  return (sub.items?.data ?? []).some((i) => i.price?.metadata?.ga_plan === plan);
}

/** Is this subscription an Active Alum one (other Get Active plans may share the Stripe account)? */
export function isActiveAlum(sub: StripeSubscription): boolean {
  return hasPlan(sub, ACTIVE_ALUM_PLAN);
}

/** Which Get Active plan a subscription belongs to, or null for anything else. */
export function planOf(sub: StripeSubscription): BillingPlan | null {
  // The subscription's own metadata wins; the price metadata is the fallback.
  for (const plan of [ACTIVE_MEMBER_PLAN, ACTIVE_ALUM_PLAN] as const) {
    if (sub.metadata?.ga_plan === plan) return plan;
  }
  for (const plan of [ACTIVE_MEMBER_PLAN, ACTIVE_ALUM_PLAN] as const) {
    if ((sub.items?.data ?? []).some((i) => i.price?.metadata?.ga_plan === plan)) return plan;
  }
  return null;
}

/** Period end on old (subscription) and new (items) API shapes; a scheduled cancel ends earlier. */
export function periodEndOf(sub: StripeSubscription): number | null {
  const itemEnds = (sub.items?.data ?? [])
    .map((i) => i.current_period_end)
    .filter((n): n is number => typeof n === 'number');
  const end = sub.current_period_end ?? (itemEnds.length ? Math.max(...itemEnds) : null);
  if (typeof sub.cancel_at === 'number' && (end === null || sub.cancel_at < end))
    return sub.cancel_at;
  return end;
}

export function toApplyArgs(
  event: StripeEvent,
  sub: StripeSubscription,
  plan: BillingPlan = ACTIVE_ALUM_PLAN,
): ApplyArgs {
  const customer = idOf(sub.customer) ?? '';
  return {
    p_event_id: event.id,
    p_event_type: event.type,
    p_customer_id: customer,
    p_subscription_id: sub.id,
    p_status: sub.status,
    p_started_at: iso(sub.start_date) ?? new Date().toISOString(),
    p_period_end: iso(periodEndOf(sub)),
    p_cancel_at_period_end: sub.cancel_at_period_end === true || typeof sub.cancel_at === 'number',
    p_ended_at: iso(sub.ended_at ?? sub.canceled_at ?? null),
    p_payment_failed: event.type === 'invoice.payment_failed',
    p_plan: plan,
  };
}

/** Handles one verified event. Throws when it should be retried by Stripe (500). */
export async function handleEvent(event: StripeEvent, deps: WebhookDeps): Promise<string> {
  if (event.livemode !== deps.livemode) {
    return deps.record(event.id, event.type, 'ignored_wrong_mode');
  }
  if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) {
    return deps.record(event.id, event.type, 'ignored_type');
  }

  // F-06: Revoke paid entitlements on chargebacks/disputes and full refunds.
  if (event.type === 'charge.dispute.created' || event.type === 'charge.refunded') {
    const o = event.data.object;
    if (event.type === 'charge.refunded') {
      const refunded = o.refunded === true;
      const amount = typeof o.amount === 'number' ? o.amount : 0;
      const amountRefunded = typeof o.amount_refunded === 'number' ? o.amount_refunded : 0;
      if (!refunded && (amount <= 0 || amountRefunded < amount)) {
        return deps.record(event.id, event.type, 'ignored_partial_refund');
      }
    }
    const customerId =
      idOf(o.customer as string | { id: string } | null) ??
      idOf((o.charge as { customer?: string | { id: string } | null } | null)?.customer ?? null);
    if (!customerId) {
      return deps.record(event.id, event.type, 'ignored_no_customer');
    }
    const reason = typeof o.reason === 'string' && o.reason.trim() ? o.reason.trim() : event.type;
    if (!deps.applyDisputeOrRefund) {
      return deps.record(event.id, event.type, 'ignored_unhandled_dispute_refund');
    }
    return deps.applyDisputeOrRefund({
      p_event_id: event.id,
      p_event_type: event.type,
      p_customer_id: customerId,
      p_subscription_id: null,
      p_reason: reason,
    });
  }

  const subId = subscriptionIdOf(event);
  if (!subId) return deps.record(event.id, event.type, 'ignored_no_subscription');

  let sub: StripeSubscription;
  try {
    sub = await deps.getSubscription(subId);
  } catch (e) {
    if (e instanceof StripeError && e.status === 404) {
      return deps.record(event.id, event.type, 'ignored_missing_subscription');
    }
    throw e;
  }
  const plan = planOf(sub);
  if (!plan) return deps.record(event.id, event.type, 'ignored_other_plan');
  const outcome = await deps.apply(toApplyArgs(event, sub, plan));
  if (event.type === 'checkout.session.completed' && deps.clearOpenCheckout) {
    const uid = typeof sub.metadata?.user_id === 'string' ? sub.metadata.user_id : null;
    if (uid) await deps.clearOpenCheckout(uid, plan).catch(() => {});
  }
  return outcome;
}
