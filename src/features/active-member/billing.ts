import * as ExpoLinking from 'expo-linking';
import { Linking } from 'react-native';

import {
  formatMembershipDate,
  formatPrice,
  isStripeHostedUrl,
  type ActiveAlumPrice,
} from '@/features/alumni';
import { supabase } from '@/lib/supabase';
import type { ActiveMemberMembership } from '@/types/database';

/**
 * Paid Active Member for approved students (Jalen, 2026-12-14: $4.99 / month after approval).
 * Same pattern as paid Active Alum: the app asks the billing Edge Function (plan
 * 'active_member') for a Stripe Checkout or Customer Portal link and opens it in the browser.
 * The subscription only changes active_member_memberships through Stripe's signed webhook, and
 * the database gives the creator tools only to approved Active Members with an active
 * subscription. The app just reads that state.
 */
export const ACTIVE_MEMBER_PLAN = 'active_member';
export type ActiveMemberPrice = ActiveAlumPrice;

export { formatMembershipDate, formatPrice };

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

async function invokeBilling<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().functions.invoke('active-alum-billing', {
    body: { ...body, plan: ACTIVE_MEMBER_PLAN },
  });
  if (error) {
    const context = (error as { context?: unknown }).context;
    if (context && typeof (context as Response).json === 'function') {
      let parsed: { error?: string } = {};
      try {
        parsed = (await (context as Response).json()) as { error?: string };
      } catch {
        // fall through to the generic error
      }
      if (parsed.error) throw new Error(parsed.error);
    }
    throw error;
  }
  return data as T;
}

/** Where Stripe sends the member back to (the Active Member screen). */
export function activeMemberReturnUrl(): string {
  return ExpoLinking.createURL('active-member');
}

export function fetchActiveMemberPrice(): Promise<ActiveMemberPrice> {
  return invokeBilling<ActiveMemberPrice>({ action: 'quote' });
}

async function openStripe(action: 'checkout' | 'portal'): Promise<void> {
  const { url } = await invokeBilling<{ url?: string }>({
    action,
    return_url: activeMemberReturnUrl(),
  });
  if (!isStripeHostedUrl(url)) throw new Error('Stripe didn’t return a checkout page. Try again.');
  await Linking.openURL(url);
}

/** Opens Stripe Checkout for the Active Member subscription in the browser. */
export function openActiveMemberCheckout(): Promise<void> {
  return openStripe('checkout');
}

/** Opens the Stripe Customer Portal (cancel, payment method, receipts). */
export function openActiveMemberPortal(): Promise<void> {
  return openStripe('portal');
}

export interface ActiveMemberStatus {
  account_type: string;
  approved: boolean;
  active: boolean;
  has_customer: boolean;
  memberships: ActiveMemberMembership[];
}

export async function fetchMyActiveMemberStatus(): Promise<ActiveMemberStatus> {
  const { data, error } = await client().rpc('my_active_member_status');
  if (error) throw error;
  const s = (data ?? {}) as Partial<ActiveMemberStatus>;
  return {
    account_type: String(s.account_type ?? ''),
    approved: s.approved === true,
    active: s.active === true,
    has_customer: s.has_customer === true,
    memberships: Array.isArray(s.memberships) ? s.memberships : [],
  };
}

export type ActiveMemberView =
  | { kind: 'active'; membership: ActiveMemberMembership; renewsOn: string | null }
  | { kind: 'canceling'; membership: ActiveMemberMembership; endsOn: string | null }
  | { kind: 'past_due'; membership: ActiveMemberMembership }
  | { kind: 'ended'; membership: ActiveMemberMembership; endedOn: string | null }
  | { kind: 'unpaid' };

function isCurrent(m: ActiveMemberMembership, now: Date): boolean {
  return (
    m.status === 'active' &&
    new Date(m.starts_at ?? 0).getTime() <= now.getTime() &&
    (m.ends_at === null || new Date(m.ends_at).getTime() > now.getTime())
  );
}

/** What the Active Member screen shows an approved member, from their memberships (newest first). */
export function activeMemberView(
  rows: ActiveMemberMembership[],
  now: Date = new Date(),
): ActiveMemberView {
  const current = rows.find((m) => isCurrent(m, now));
  if (current) {
    if (current.cancel_at_period_end) {
      return {
        kind: 'canceling',
        membership: current,
        endsOn: current.current_period_end ?? current.ends_at ?? null,
      };
    }
    return { kind: 'active', membership: current, renewsOn: current.current_period_end };
  }
  const pastDue = rows.find((m) => m.status === 'past_due');
  if (pastDue) return { kind: 'past_due', membership: pastDue };
  const latest = rows[0];
  if (latest) {
    return {
      kind: 'ended',
      membership: latest,
      endedOn: latest.ended_at ?? latest.ends_at ?? null,
    };
  }
  return { kind: 'unpaid' };
}

export const ACTIVE_MEMBER_BENEFITS = [
  'Create, publish and manage events',
  'Publish posts',
  'Manage your organization profile',
  'See attendance and analytics for your events',
  'Get AI feedback on your events',
] as const;
