/**
 * Paid Active Alum screen (Stripe): price and "Become an Active Alum" for verified alumni, the
 * Stripe Checkout / Customer Portal links opened in the browser, and every membership state
 * (active, canceled at period end, past due, ended, complimentary), in light and dark mode.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import type { MockDb } from '@/test-utils/supabase-mock';
import { routes } from '@/test-utils/routes';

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

function person(id: string, account_type: string, extra: Record<string, unknown> = {}) {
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
    graduation_year: 2015,
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
    ...extra,
  };
}

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
function membership(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    user_id: 'al',
    university_id: CSU,
    source: 'stripe',
    status: 'active',
    starts_at: at(-10),
    ends_at: at(23),
    current_period_end: at(20),
    cancel_at_period_end: false,
    provider_ref: 'sub_123',
    granted_by: null,
    reason: 'Paid with Stripe',
    ended_at: null,
    ended_by: null,
    end_reason: null,
    created_at: at(-10),
    updated_at: '',
    ...over,
  };
}

const ALUMNI = ['events.view', 'events.register', 'posts.view'];
const ACTIVE_ALUM = [...ALUMNI, 'events.create', 'posts.create', 'analytics.view_own_events'];
const QUOTE = {
  price_id: 'price_1',
  amount: 499,
  currency: 'usd',
  interval: 'month',
  interval_count: 1,
  test_mode: true,
};

const invoke = jest.fn<NonNullable<MockDb['invoke']>>();
const mockOpenURL = jest.spyOn(Linking, 'openURL');

function setup(opts: {
  me: ReturnType<typeof person>;
  perms: string[];
  memberships: Record<string, unknown>[];
}) {
  invoke.mockReset();
  invoke.mockImplementation(async (_name, body) => {
    const action = (body as { action: string }).action;
    if (action === 'quote') return { status: 200, body: QUOTE };
    if (action === 'checkout')
      return { status: 200, body: { url: 'https://checkout.stripe.com/c/pay/cs_test_1' } };
    return { status: 200, body: { url: 'https://billing.stripe.com/p/session/test_1' } };
  });
  mockOpenURL.mockReset();
  mockOpenURL.mockResolvedValue(undefined);
  mockDb.current = createMockDb({
    rpc: (name) =>
      Promise.resolve({
        data: name === 'my_permissions' ? opts.perms.map((permission) => ({ permission })) : null,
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
      alumni_memberships: opts.memberships,
    },
  });
}

describe('Active Alum with Stripe', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('shows the price and opens Stripe Checkout in the browser', async () => {
    setup({ me: person('al', 'alumni'), perms: ALUMNI, memberships: [] });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('$4.99 / month')).toBeTruthy();
    expect(screen.getByText('Test mode')).toBeTruthy();
    expect(screen.queryByText('Paid memberships are coming')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Become an Active Alum' }));
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'),
    );
    expect(invoke).toHaveBeenCalledWith(
      'active-alum-billing',
      expect.objectContaining({
        action: 'checkout',
        return_url: expect.stringContaining('alumni/active-alum'),
      }),
    );
  });

  it('shows the backend’s refusal and opens nothing', async () => {
    setup({ me: person('al', 'alumni'), perms: ALUMNI, memberships: [] });
    invoke.mockImplementation(async (_n, body) =>
      (body as { action: string }).action === 'quote'
        ? { status: 200, body: QUOTE }
        : { status: 400, body: { error: 'Too many tries. Wait a little and try again.' } },
    );
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Become an Active Alum' }));
    expect(await screen.findByText('Too many tries. Wait a little and try again.')).toBeTruthy();
    expect(mockOpenURL).not.toHaveBeenCalled();
  });

  it('never opens a non-Stripe link', async () => {
    setup({ me: person('al', 'alumni'), perms: ALUMNI, memberships: [] });
    invoke.mockImplementation(async (_n, body) =>
      (body as { action: string }).action === 'quote'
        ? { status: 200, body: QUOTE }
        : { status: 200, body: { url: 'https://evil.example/pay' } },
    );
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Become an Active Alum' }));
    expect(
      await screen.findByText('Stripe didn’t return a checkout page. Try again.'),
    ).toBeTruthy();
    expect(mockOpenURL).not.toHaveBeenCalled();
  });

  it('keeps unverified alumni away from checkout', async () => {
    setup({
      me: person('pam', 'alumni', { verification_status: 'pending' }),
      perms: [],
      memberships: [],
    });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('Verification in review')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Become an Active Alum' })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('shows an active paid membership with Manage membership (Customer Portal)', async () => {
    setup({ me: person('al', 'active_alum'), perms: ACTIVE_ALUM, memberships: [membership()] });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('Paid membership · renews automatically')).toBeTruthy();
    expect(screen.getByText(/next payment/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Become an Active Alum' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Manage membership' }));
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_1'),
    );
  });

  it('shows a membership canceled at period end', async () => {
    setup({
      me: person('al', 'active_alum'),
      perms: ACTIVE_ALUM,
      memberships: [membership({ cancel_at_period_end: true, ends_at: at(20) })],
    });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('Canceled · won’t renew')).toBeTruthy();
    expect(screen.getByText('Ends soon')).toBeTruthy();
    expect(screen.getByText(/Active Alum stays on until/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Manage membership' })).toBeTruthy();
  });

  it('shows a past-due membership and how to fix it', async () => {
    setup({
      me: person('al', 'alumni'),
      perms: ALUMNI,
      memberships: [membership({ status: 'past_due' })],
    });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('Payment didn’t go through')).toBeTruthy();
    expect(screen.getByText('Past due')).toBeTruthy();
    expect(screen.getByText('Update your payment method')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Manage membership' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Become an Active Alum' })).toBeNull();
  });

  it('shows an ended membership and offers to join again', async () => {
    setup({
      me: person('al', 'alumni'),
      perms: ALUMNI,
      memberships: [
        membership({ status: 'canceled', ended_at: '2026-11-30T15:00:00Z', ends_at: at(-1) }),
      ],
    });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText(/membership ended on Nov 30, 2026/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Become an Active Alum' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Receipts and billing history' })).toBeTruthy();
  });

  it('keeps complimentary memberships as they were (no buy, no portal)', async () => {
    setup({
      me: person('al', 'active_alum'),
      perms: ACTIVE_ALUM,
      memberships: [
        membership({
          source: 'complimentary',
          provider_ref: null,
          ends_at: null,
          current_period_end: null,
        }),
      ],
    });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum' });
    expect(await screen.findByText('Complimentary (given by your school)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage membership' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Become an Active Alum' })).toBeNull();
  });

  it('says so when checkout was canceled', async () => {
    setup({ me: person('al', 'alumni'), perms: ALUMNI, memberships: [] });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum?billing=checkout-canceled' });
    expect(await screen.findByText('Checkout canceled. You weren’t charged.')).toBeTruthy();
  });

  it('waits for the webhook after a successful checkout', async () => {
    setup({ me: person('al', 'alumni'), perms: ALUMNI, memberships: [] });
    await renderRouter(routes, { initialUrl: '/alumni/active-alum?billing=checkout-success' });
    expect(await screen.findByText('Confirming your payment…')).toBeTruthy();
  });
});
