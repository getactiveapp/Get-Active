/**
 * Android Google Play Billing UI & client flow tests:
 * - Android Active Member ($4.99/mo) & Active Alum ($7.99/mo) paywalls show Google Play subscriptions
 *   and NEVER show Stripe checkout links, Stripe copy, or web pricing.
 * - Purchase flow: prepare -> requestPurchase -> verify -> acknowledge ONLY after server verify.
 * - Handles pending, canceled, failed, restore, Manage in Google Play, and cross-provider Stripe guard.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as ExpoIap from 'expo-iap';
import { renderRouter } from 'expo-router/testing-library';
import { Platform } from 'react-native';

import { PLAY_PRODUCT_IDS } from '@/features/play-billing';
import { routes } from '@/test-utils/routes';
import type { MockDb } from '@/test-utils/supabase-mock';

const mockDb: { current: MockDb | null } = { current: null };

jest.mock('@/lib/supabase', () => {
  const { createSupabaseMock } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
    '@/test-utils/supabase-mock',
  );
  return {
    supabase: createSupabaseMock(() => {
      if (!mockDb.current) throw new Error('mock db not set');
      return mockDb.current;
    }),
    startAuthAutoRefresh: () => () => undefined,
  };
});

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: (k: string) => Promise.resolve(store.get(k) ?? null),
    setItemAsync: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
    deleteItemAsync: (k: string) => Promise.resolve(void store.delete(k)),
  };
});

const { createMockDb } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
  '@/test-utils/supabase-mock',
);

const CSU = 'csu';
const university = {
  id: CSU,
  name: 'Central State University',
  short_name: 'CSU',
  slug: 'central-state',
  city: 'Wilberforce',
  state: 'OH',
  timezone: 'America/New_York',
  latitude: 39.71,
  longitude: -83.88,
  yard_boundary_m: 1600,
  is_active: true,
  created_at: '',
  updated_at: 'u1',
};

function person(id: string, account_type: string) {
  return {
    id,
    university_id: CSU,
    account_type,
    verification_status: 'verified',
    display_name: id.toUpperCase(),
    username: null,
    avatar_path: null,
    bio: '',
    job_title: null,
    graduation_year: 2026,
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
  };
}

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const invoke = jest.fn<NonNullable<MockDb['invoke']>>();
const originalOS = Platform.OS;

function setupPlayProduct(plan: 'active_member' | 'active_alum', displayPrice: string) {
  const sku = PLAY_PRODUCT_IDS[plan];
  (ExpoIap.fetchProducts as jest.Mock).mockImplementation(async () => [
    {
      id: sku,
      platform: 'android',
      type: 'subs',
      title: plan === 'active_member' ? 'Active Member' : 'Active Alum',
      description: 'Monthly subscription',
      currency: 'USD',
      displayPrice,
      nameAndroid: plan,
      productStatusAndroid: 'ok',
      subscriptionOffers: [
        {
          id: 'monthly',
          basePlanIdAndroid: 'monthly',
          offerTokenAndroid: 'offer-tok-monthly',
          displayPrice,
          price: plan === 'active_member' ? 4.99 : 7.99,
        },
      ],
    },
  ]);
}

function makeDb(opts: {
  me: ReturnType<typeof person>;
  alumniMemberships?: Record<string, unknown>[];
  activeMemberMemberships?: Record<string, unknown>[];
}) {
  const am = opts.activeMemberMemberships ?? [];
  const al = opts.alumniMemberships ?? [];
  return createMockDb({
    rpc: (name) =>
      Promise.resolve({
        data:
          name === 'my_permissions'
            ? [{ permission: 'events.view' }]
            : name === 'my_active_member_status'
              ? {
                  account_type: opts.me.account_type,
                  approved: opts.me.account_type === 'active_member',
                  active: am.some((m) => m.status === 'active'),
                  has_customer: false,
                  memberships: am,
                }
              : null,
        error: null,
      }),
    invoke,
    session: {
      user: { id: opts.me.id, email: opts.me.id + '@x.com' },
      access_token: 't',
      refresh_token: 'r',
    },
    tables: {
      profiles: [opts.me],
      universities: [university],
      interests: [],
      profile_interests: [],
      notifications: [],
      notification_preferences: [],
      active_member_applications: [],
      active_member_memberships: am,
      alumni_memberships: al,
    },
  });
}

describe('Android Google Play Billing screens', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    (ExpoIap.initConnection as jest.Mock).mockImplementation(async () => true);
    (ExpoIap.getAvailablePurchases as jest.Mock).mockImplementation(async () => []);
    (ExpoIap.deepLinkToSubscriptionsAndroid as jest.Mock).mockImplementation(async () => undefined);
    (ExpoIap.finishTransaction as jest.Mock).mockImplementation(async () => undefined);
    (ExpoIap.purchaseUpdatedListener as jest.Mock).mockImplementation(() => ({
      remove: () => undefined,
    }));
    (ExpoIap.purchaseErrorListener as jest.Mock).mockImplementation(() => ({
      remove: () => undefined,
    }));
    (ExpoIap.requestPurchase as jest.Mock).mockImplementation(async () => null);
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  });

  it('shows Google Play $4.99 paywall on Android Active Member with zero Stripe/web pricing mentions', async () => {
    setupPlayProduct('active_member', '$4.99');
    mockDb.current = makeDb({ me: person('stu1', 'active_member') });

    await renderRouter(routes, { initialUrl: '/active-member' });

    await waitFor(() => expect(screen.getByText('$4.99 / month')).toBeTruthy());
    expect(screen.getByText('Subscribe with Google Play')).toBeTruthy();
    expect(screen.getByText('Restore purchases')).toBeTruthy();
    expect(screen.queryByText(/Stripe/i)).toBeNull();
    expect(screen.queryByText(/browser/i)).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith('active-alum-billing', expect.anything());
  });

  it('runs prepare -> Play purchase -> server verify -> acknowledge and handles canceled, pending, and restore', async () => {
    setupPlayProduct('active_alum', '$7.99');
    mockDb.current = makeDb({ me: person('alum1', 'alumni') });

    let onUpdate: ((p: Record<string, unknown>) => void) | null = null;
    let onError: ((e: Record<string, unknown>) => void) | null = null;
    (ExpoIap.purchaseUpdatedListener as jest.Mock).mockImplementation((cb: unknown) => {
      onUpdate = cb as (p: Record<string, unknown>) => void;
      return { remove: () => undefined };
    });
    (ExpoIap.purchaseErrorListener as jest.Mock).mockImplementation((cb: unknown) => {
      onError = cb as (e: Record<string, unknown>) => void;
      return { remove: () => undefined };
    });

    invoke.mockImplementation(async (name, body) => {
      const action = (body as { action?: string })?.action;
      if (name === 'play-billing' && action === 'prepare') {
        return {
          status: 200,
          body: {
            eligible: true,
            product_id: PLAY_PRODUCT_IDS.active_alum,
            obfuscated_account_id: 'a'.repeat(64),
          },
        };
      }
      if (name === 'play-billing' && action === 'verify') {
        return {
          status: 200,
          body: { status: 'active', active: true, acknowledged: false },
        };
      }
      if (name === 'play-billing' && action === 'restore') {
        return {
          status: 200,
          body: { active: true, message: 'Your Google Play subscription has been restored.' },
        };
      }
      return { status: 400, body: { error: 'unexpected' } };
    });

    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    await waitFor(() => expect(screen.getByText('$7.99 / month')).toBeTruthy());

    const subButton = () =>
      screen.getByRole('button', { name: 'Become an Active Alum with Google Play' });

    // 1. User cancels purchase
    (ExpoIap.requestPurchase as jest.Mock).mockImplementationOnce(async () => {
      onError?.({ code: ExpoIap.ErrorCode.UserCancelled, message: 'Cancelled' });
      return null;
    });
    await fireEvent.press(subButton());
    await waitFor(() => expect(screen.getByText(/Purchase canceled/i)).toBeTruthy());
    await waitFor(() => expect(subButton().props.accessibilityState?.disabled).toBe(false));
    expect(ExpoIap.finishTransaction).not.toHaveBeenCalled();

    // 2. Pending purchase -> never acknowledges
    (ExpoIap.requestPurchase as jest.Mock).mockImplementationOnce(async () => {
      onUpdate?.({
        productId: PLAY_PRODUCT_IDS.active_alum,
        purchaseState: 'pending',
        purchaseToken: 'tok_pending_123456',
        store: 'google',
      });
      return null;
    });
    await fireEvent.press(subButton());
    await waitFor(() => expect(screen.getByText('Payment pending')).toBeTruthy());
    await waitFor(() => expect(subButton().props.accessibilityState?.disabled).toBe(false));
    expect(ExpoIap.finishTransaction).not.toHaveBeenCalled();

    // 3. Completed purchase -> verifies on server BEFORE acknowledging
    (ExpoIap.requestPurchase as jest.Mock).mockImplementationOnce(async () => {
      onUpdate?.({
        productId: PLAY_PRODUCT_IDS.active_alum,
        purchaseState: 'purchased',
        purchaseToken: 'tok_valid_1234567890',
        isAcknowledgedAndroid: false,
        store: 'google',
      });
      return null;
    });
    await fireEvent.press(subButton());
    await waitFor(() => expect(ExpoIap.finishTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(subButton().props.accessibilityState?.disabled).toBe(false));
    expect(invoke).toHaveBeenCalledWith('play-billing', {
      action: 'verify',
      plan: 'active_alum',
      purchase_token: 'tok_valid_1234567890',
      product_id: PLAY_PRODUCT_IDS.active_alum,
    });

    // 4. Restore purchases
    (ExpoIap.getAvailablePurchases as jest.Mock).mockImplementationOnce(async () => [
      { productId: PLAY_PRODUCT_IDS.active_alum, purchaseToken: 'tok_restore_1234567890' },
    ]);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore purchases' }));
    await waitFor(() => expect(screen.getByText(/has been restored/i)).toBeTruthy());
  });

  it('opens Google Play subscription management for an active Google Play subscription', async () => {
    const me = person('alum2', 'active_alum');
    mockDb.current = makeDb({
      me,
      alumniMemberships: [
        {
          id: 'm1',
          user_id: me.id,
          university_id: CSU,
          source: 'google_play',
          status: 'active',
          starts_at: at(-5),
          ends_at: at(28),
          current_period_end: at(25),
          cancel_at_period_end: false,
          provider_ref: 'gp_' + '1'.repeat(64),
          granted_by: null,
          reason: null,
          ended_at: null,
          ended_by: null,
          end_reason: null,
          created_at: at(-5),
          updated_at: '',
        },
      ],
    });

    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    await waitFor(() => expect(screen.getByText('Manage in Google Play')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Manage in Google Play' }));
    await waitFor(() =>
      expect(ExpoIap.deepLinkToSubscriptionsAndroid).toHaveBeenCalledWith({
        skuAndroid: PLAY_PRODUCT_IDS.active_alum,
        packageNameAndroid: 'com.getactive.app',
      }),
    );
  });

  it('blocks duplicate purchase on Android when user already has an active Stripe subscription', async () => {
    const me = person('alum3', 'active_alum');
    mockDb.current = makeDb({
      me,
      alumniMemberships: [
        {
          id: 'm2',
          user_id: me.id,
          university_id: CSU,
          source: 'stripe',
          status: 'active',
          starts_at: at(-5),
          ends_at: at(28),
          current_period_end: at(25),
          cancel_at_period_end: false,
          provider_ref: 'sub_existing123',
          granted_by: null,
          reason: 'Paid with Stripe',
          ended_at: null,
          ended_by: null,
          end_reason: null,
          created_at: at(-5),
          updated_at: '',
        },
      ],
    });

    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    await waitFor(() => expect(screen.getByText(/active from another device/i)).toBeTruthy());
    expect(screen.queryByText(/Stripe/i)).toBeNull();
    expect(screen.queryByText(/Become an Active Alum/i)).toBeNull();
  });
});
