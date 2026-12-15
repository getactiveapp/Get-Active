import * as ExpoLinking from 'expo-linking';
import { Linking } from 'react-native';

import { supabase } from '@/lib/supabase';
import type { AlumniMembership } from '@/types/database';

import { isCurrentMembership } from './api';

/**
 * Paid Active Alum (spec §52-§53). The app never handles payment details: it asks the
 * active-alum-billing Edge Function for a Stripe Checkout or Customer Portal link and opens it in
 * the phone's browser (outside web checkout). Membership only changes when Stripe's signed webhook
 * updates alumni_memberships on the backend; the app just re-reads it.
 */
export const BILLING_FUNCTION = 'active-alum-billing';

export interface ActiveAlumPrice {
  price_id: string;
  amount: number;
  currency: string;
  interval: 'day' | 'week' | 'month' | 'year';
  interval_count: number;
  test_mode: boolean;
}

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

async function invokeBilling<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().functions.invoke(BILLING_FUNCTION, { body });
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

/** Where Stripe sends the member back to (this screen, in whichever app variant is running). */
export function billingReturnUrl(): string {
  return ExpoLinking.createURL('alumni/active-alum');
}

export async function fetchActiveAlumPrice(): Promise<ActiveAlumPrice> {
  return invokeBilling<ActiveAlumPrice>({ action: 'quote' });
}

/** Only Stripe's own hosted pages are opened. */
export function isStripeHostedUrl(url: unknown): url is string {
  // A plain pattern (not URL parsing) so it behaves the same on every JS engine.
  return typeof url === 'string' && /^https:\/\/(checkout|billing)\.stripe\.com\/[^\s]*$/.test(url);
}

async function openStripe(action: 'checkout' | 'portal'): Promise<void> {
  const { url } = await invokeBilling<{ url?: string }>({ action, return_url: billingReturnUrl() });
  if (!isStripeHostedUrl(url)) throw new Error('Stripe didn’t return a checkout page. Try again.');
  await Linking.openURL(url);
}

/** Opens Stripe Checkout for Active Alum in the browser. */
export function openActiveAlumCheckout(): Promise<void> {
  return openStripe('checkout');
}

/** Opens the Stripe Customer Portal (cancel, payment method, receipts). */
export function openMembershipPortal(): Promise<void> {
  return openStripe('portal');
}

export function formatPrice(
  p: Pick<ActiveAlumPrice, 'amount' | 'currency' | 'interval' | 'interval_count'>,
): string {
  const value = (p.amount / 100).toFixed(2);
  const money =
    p.currency.toLowerCase() === 'usd' ? '$' + value : value + ' ' + p.currency.toUpperCase();
  const every = p.interval_count === 1 ? p.interval : p.interval_count + ' ' + p.interval + 's';
  return money + ' / ' + every;
}

export type MembershipView =
  | { kind: 'none' }
  | { kind: 'complimentary'; membership: AlumniMembership }
  | { kind: 'active'; membership: AlumniMembership; renewsOn: string | null }
  | { kind: 'canceling'; membership: AlumniMembership; endsOn: string | null }
  | { kind: 'past_due'; membership: AlumniMembership }
  | { kind: 'ended'; membership: AlumniMembership; endedOn: string | null };

/** What the Active Alum screen shows, from the member's memberships (newest first). */
export function membershipView(rows: AlumniMembership[], now: Date = new Date()): MembershipView {
  const current = rows.find((m) => isCurrentMembership(m, now));
  if (current) {
    if (current.source === 'complimentary') return { kind: 'complimentary', membership: current };
    if (current.cancel_at_period_end) {
      return {
        kind: 'canceling',
        membership: current,
        endsOn: current.current_period_end ?? current.ends_at,
      };
    }
    return { kind: 'active', membership: current, renewsOn: current.current_period_end };
  }
  const pastDue = rows.find((m) => m.source !== 'complimentary' && m.status === 'past_due');
  if (pastDue) return { kind: 'past_due', membership: pastDue };
  const latest = rows[0];
  if (latest) {
    return { kind: 'ended', membership: latest, endedOn: latest.ended_at ?? latest.ends_at };
  }
  return { kind: 'none' };
}

/** Has the member ever paid with Stripe (so the Customer Portal has something to show)? */
export function hasPaidHistory(rows: AlumniMembership[]): boolean {
  return rows.some((m) => m.source === 'stripe');
}
