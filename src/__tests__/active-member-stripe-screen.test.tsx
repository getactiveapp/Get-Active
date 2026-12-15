/**
 * Paid Active Member for approved students (Stripe, $4.99 / month): the "subscribe to activate"
 * state for approved-but-unpaid members, the Stripe Checkout / Customer Portal links, and the
 * active, canceled at period end, past due and ended states. Students who aren't approved still
 * see the application form.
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
    graduation_year: 2027,
    verified_at: '2026-12-01T00:00:00Z',
    verification_note: null,
    created_at: '',
    updated_at: '',
  };
}

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
function membership(over: Record<string, unknown> = {}) {
  return {
    id: 'am1',
    user_id: 'mo',
    university_id: CSU,
    source: 'stripe',
    status: 'active',
    starts_at: at(-10),
    ends_at: at(23),
    current_period_end: at(20),
    cancel_at_period_end: false,
    provider_ref: 'sub_am1',
    ended_at: null,
    end_reason: null,
    created_at: at(-10),
    updated_at: '',
    ...over,
  };
}

const STUDENT = ['events.view', 'events.register', 'posts.view'];
const CREATOR = [...STUDENT, 'events.create', 'posts.create', 'analytics.view_own_events'];
const QUOTE = {
  price_id: 'price_am',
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
  memberships?: Record<string, unknown>[];
  hasCustomer?: boolean;
}) {
  const memberships = opts.memberships ?? [];
  invoke.mockReset();
  invoke.mockImplementation(async (_name, body) => {
    const action = (body as { action: string }).action;
    if (action === 'quote') return { status: 200, body: QUOTE };
    if (action === 'checkout')
      return { status: 200, body: { url: 'https://checkout.stripe.com/c/pay/cs_test_am' } };
    return { status: 200, body: { url: 'https://billing.stripe.com/p/session/test_am' } };
  });
  mockOpenURL.mockReset();
  mockOpenURL.mockResolvedValue(undefined);
  mockDb.current = createMockDb({
    rpc: (name) =>
      Promise.resolve({
        data:
          name === 'my_permissions'
            ? opts.perms.map((permission) => ({ permission }))
            : name === 'my_active_member_status'
              ? {
                  account_type: opts.me.account_type,
                  approved: opts.me.account_type === 'active_member',
                  active: false,
                  has_customer: opts.hasCustomer ?? memberships.length > 0,
                  memberships,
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
      active_member_memberships: memberships,
    },
  });
}

describe('Paid Active Member with Stripe', () => {
  beforeEach(() => {
    mockDb.current = null;
  });

  it('approved but unpaid: shows "subscribe to activate", the $4.99 price and opens Checkout', async () => {
    setup({ me: person('mo', 'active_member'), perms: STUDENT });
    await renderRouter(routes, { initialUrl: '/active-member' });
    expect(await screen.findByText('Subscribe to activate')).toBeTruthy();
    expect(await screen.findByText('$4.99 / month')).toBeTruthy();
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.queryByText('You’re an Active Member')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Subscribe to Active Member' }));
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_am'),
    );
    expect(invoke).toHaveBeenCalledWith(
      'active-alum-billing',
      expect.objectContaining({
        action: 'checkout',
        plan: 'active_member',
        return_url: expect.stringContaining('active-member'),
      }),
    );
  });

  it('active: shows the subscription and opens Manage subscription', async () => {
    setup({ me: person('mo', 'active_member'), perms: CREATOR, memberships: [membership()] });
    await renderRouter(routes, { initialUrl: '/active-member' });
    expect(await screen.findByText('You’re an Active Member')).toBeTruthy();
    expect(screen.getByText('Paid subscription · renews automatically')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Subscribe to Active Member' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Manage subscription' }));
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_am'),
    );
    expect(invoke).toHaveBeenCalledWith(
      'active-alum-billing',
      expect.objectContaining({ action: 'portal', plan: 'active_member' }),
    );
  });

  it('canceled at period end: stays on until the end, with Manage subscription', async () => {
    setup({
      me: person('mo', 'active_member'),
      perms: CREATOR,
      memberships: [membership({ cancel_at_period_end: true, ends_at: at(20) })],
    });
    await renderRouter(routes, { initialUrl: '/active-member' });
    expect(await screen.findByText('Canceled · won’t renew')).toBeTruthy();
    expect(screen.getByText('Ends soon')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Manage subscription' })).toBeTruthy();
  });

  it('past due: says the creator tools are paused and offers Manage subscription', async () => {
    setup({
      me: person('mo', 'active_member'),
      perms: STUDENT,
      memberships: [membership({ status: 'past_due' })],
    });
    await renderRouter(routes, { initialUrl: '/active-member' });
    expect(await screen.findByText('Payment didn’t go through')).toBeTruthy();
    expect(screen.getByText('Past due')).toBeTruthy();
    expect(screen.getByText('Update your payment method')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Subscribe to Active Member' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Manage subscription' }));
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_am'),
    );
  });

  it('ended: offers to subscribe again', async () => {
    setup({
      me: person('mo', 'active_member'),
      perms: STUDENT,
      memberships: [membership({ status: 'canceled', ended_at: at(-1), ends_at: at(-1) })],
    });
    await renderRouter(routes, { initialUrl: '/active-member' });
    expect(await screen.findByRole('button', { name: 'Subscribe again' })).toBeTruthy();
    expect(screen.getByText(/Your approval stays/)).toBeTruthy();
  });

  it('shows the backend refusal (not approved) and opens nothing', async () => {
    setup({ me: person('mo', 'active_member'), perms: STUDENT });
    await renderRouter(routes, { initialUrl: '/active-member' });
    await screen.findByText('Subscribe to activate');
    invoke.mockImplementation(async (_n, body) =>
      (body as { action: string }).action === 'quote'
        ? { status: 200, body: QUOTE }
        : {
            status: 400,
            body: { error: 'Your Active Member application has to be approved first.' },
          },
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Subscribe to Active Member' }));
    expect(
      await screen.findByText('Your Active Member application has to be approved first.'),
    ).toBeTruthy();
    expect(mockOpenURL).not.toHaveBeenCalled();
  });

  it('never opens a non-Stripe link', async () => {
    setup({ me: person('mo', 'active_member'), perms: STUDENT });
    await renderRouter(routes, { initialUrl: '/active-member' });
    await screen.findByText('Subscribe to activate');
    invoke.mockImplementation(async (_n, body) =>
      (body as { action: string }).action === 'quote'
        ? { status: 200, body: QUOTE }
        : { status: 200, body: { url: 'https://evil.example/pay' } },
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Subscribe to Active Member' }));
    expect(
      await screen.findByText('Stripe didn’t return a checkout page. Try again.'),
    ).toBeTruthy();
    expect(mockOpenURL).not.toHaveBeenCalled();
  });

  it('students who are not approved still see the application form', async () => {
    setup({ me: person('st', 'student'), perms: STUDENT });
    await renderRouter(routes, { initialUrl: '/active-member' });
    expect(await screen.findByRole('button', { name: 'Submit application' })).toBeTruthy();
    expect(screen.queryByText('Subscribe to activate')).toBeNull();
  });
});
