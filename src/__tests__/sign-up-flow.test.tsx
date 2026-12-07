import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { routes } from '@/test-utils/routes';

// A fake Supabase client: real rules from the launch migration, recorded auth calls.
const mockSignUp = jest.fn<(args: unknown) => Promise<unknown>>();
const mockRpc = jest.fn<(name: string, args: unknown) => Promise<unknown>>();
const mockSignIn = jest.fn<(args: unknown) => Promise<unknown>>();

jest.mock('@/lib/supabase', () => {
  const university = {
    id: 'csu',
    name: 'Central State University',
    short_name: 'CSU',
    slug: 'central-state',
    city: 'Wilberforce',
    state: 'OH',
    timezone: 'America/New_York',
    is_active: true,
    created_at: '',
    updated_at: '',
  };
  const rules = [
    ['student', '.csu', 'jdoe.csu@centralstate.edu'],
    ['faculty', null, 'jdoe@centralstate.edu'],
    ['staff', null, 'jdoe@centralstate.edu'],
  ].map(([account_type, required_local_suffix, example], i) => ({
    id: `r${i}`,
    university_id: 'csu',
    account_type,
    domain: 'centralstate.edu',
    required_local_suffix,
    example,
    created_at: '',
  }));
  const table = (rows: unknown[]) => {
    const result = Promise.resolve({ data: rows, error: null });
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: () => result,
      then: result.then.bind(result),
    };
    return chain;
  };
  return {
    supabase: {
      from: (name: string) => table(name === 'universities' ? [university] : rules),
      rpc: (name: string, args: unknown) => mockRpc(name, args),
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
        signUp: (args: unknown) => mockSignUp(args),
        signInWithPassword: (args: unknown) => mockSignIn(args),
        resend: () => Promise.resolve({ error: null }),
      },
    },
    startAuthAutoRefresh: () => () => undefined,
  };
});

async function fillStudentForm(email: string) {
  await fireEvent.press(await screen.findByText('Student'));
  await fireEvent.changeText(screen.getByLabelText('Full name'), 'Jo Doe');
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), 'Marauders2026');
  await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'Marauders2026');
}

describe('sign-up flow', () => {
  beforeEach(() => {
    mockSignUp.mockReset();
    mockRpc.mockReset();
    mockSignIn.mockReset();
  });

  it('shows Central State and refuses a non-.csu student email before calling Auth', async () => {
    await renderRouter(routes, { initialUrl: '/sign-up' });
    await fillStudentForm('jdoe@centralstate.edu');
    expect(screen.getByText('Central State University')).toBeTruthy();
    await fireEvent.press(screen.getByText('Create account'));
    expect(await screen.findByText(/Students sign up with their student email/)).toBeTruthy();
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  it('signs up a .csu student with the metadata the backend validates, then asks for the code', async () => {
    mockRpc.mockResolvedValue({ data: true, error: null });
    mockSignUp.mockResolvedValue({ data: { session: null, user: { id: 'u' } }, error: null });
    await renderRouter(routes, { initialUrl: '/sign-up' });
    await fillStudentForm('JDoe.csu@CentralState.edu');
    await fireEvent.press(screen.getByText('Create account'));

    expect(await screen.findByText('Confirm your email')).toBeTruthy();
    expect(mockRpc).toHaveBeenCalledWith('check_signup_email', {
      p_university_id: 'csu',
      p_account_type: 'student',
      p_email: 'jdoe.csu@centralstate.edu',
    });
    expect(mockSignUp).toHaveBeenCalledWith({
      email: 'jdoe.csu@centralstate.edu',
      password: 'Marauders2026',
      options: {
        data: { account_type: 'student', university_id: 'csu', display_name: 'Jo Doe' },
        emailRedirectTo: expect.stringContaining('auth-callback'),
      },
    });
  });

  it('shows the Auth error when sign-up is refused', async () => {
    mockRpc.mockResolvedValue({ data: true, error: null });
    const { AuthApiError } =
      jest.requireActual<typeof import('@supabase/supabase-js')>('@supabase/supabase-js');
    mockSignUp.mockResolvedValue({
      data: { session: null, user: null },
      error: new AuthApiError('Email rate limit exceeded', 429, 'over_email_send_rate_limit'),
    });
    await renderRouter(routes, { initialUrl: '/sign-up' });
    await fillStudentForm('jdoe.csu@centralstate.edu');
    await fireEvent.press(screen.getByText('Create account'));
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
  });

  it('sign-in surfaces wrong-password errors', async () => {
    const { AuthApiError } =
      jest.requireActual<typeof import('@supabase/supabase-js')>('@supabase/supabase-js');
    mockSignIn.mockResolvedValue({
      data: { session: null, user: null },
      error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials'),
    });
    await renderRouter(routes, { initialUrl: '/sign-in' });
    await fireEvent.changeText(await screen.findByLabelText('Email'), 'jdoe.csu@centralstate.edu');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'Wrong12345A');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That email and password don’t match an account.')).toBeTruthy();
  });
});
