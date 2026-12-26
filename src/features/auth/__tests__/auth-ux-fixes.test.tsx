import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AuthError } from '@supabase/supabase-js';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import AuthCallbackScreen from '@/app/(auth)/auth-callback';
import { signUp } from '@/features/auth/api';
import { authErrorMessage } from '@/features/auth/errors';
import { MyProfileProvider, useMyProfile } from '@/features/profile/use-my-profile';
import { ThemeProvider } from '@/theme';

const mockReplace = jest.fn();
const mockSignUp = jest.fn<() => Promise<{ data: unknown; error: unknown }>>();
const mockMaybeSingle = jest.fn<() => Promise<{ data: unknown; error: unknown }>>();

jest.mock('expo-linking', () => ({
  createURL: (path: string) => `getactive://${path}`,
}));

jest.mock('expo-router', () => ({
  router: {
    replace: (href: string) => mockReplace(href),
  },
  useLocalSearchParams: () => ({
    error_description: 'pkce_code_verifier_not_found',
  }),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signUp: () => mockSignUp(),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => mockMaybeSingle(),
        }),
      }),
    }),
  },
}));

jest.mock('@/features/auth/session-provider', () => ({
  useSession: () => ({
    status: 'signed_in',
    session: { user: { id: 'user-123' } },
    devPreview: false,
    recovery: false,
  }),
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Auth UX fixes', () => {
  it('detects repeated sign-up when identities array is empty', async () => {
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [] } },
      error: null,
    });

    const result = await signUp({
      accountType: 'alumni',
      universityId: 'uni-1',
      displayName: 'Ray',
      email: 'ray@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
      jobTitle: '',
      graduationYear: '2024',
    });

    expect(result).toEqual({ needsConfirmation: false, alreadyExists: true });
  });

  it('maps pkce_code_verifier_not_found and PKCE error text to plain English', () => {
    const authErr = new AuthError('PKCE failed', 400, 'pkce_code_verifier_not_found');
    expect(authErrorMessage(authErr)).toMatch(/different device|older email/i);
    expect(
      authErrorMessage(
        new Error('invalid request: both auth code and code verifier should be non-empty'),
      ),
    ).toMatch(/confirmation code/i);
  });

  it('offers Enter confirmation code button on auth-callback error screen', async () => {
    await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <ThemeProvider scheme="light">
          <AuthCallbackScreen />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    const codeButton = screen.getByText('Enter confirmation code');
    expect(codeButton).toBeTruthy();
    fireEvent.press(codeButton);
    expect(mockReplace).toHaveBeenCalledWith('/verify-email');
  });

  it('keeps last known profile rendered during reload() without flashing loading', async () => {
    let resolveSecond!: (value: { data: unknown; error: unknown }) => void;
    mockMaybeSingle
      .mockResolvedValueOnce({
        data: { id: 'user-123', display_name: 'Jalen', verification_status: 'pending' },
        error: null,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    let triggerReload!: () => void;
    const statuses: string[] = [];

    function Probe() {
      const profile = useMyProfile();
      triggerReload = profile.reload;
      statuses.push(`${profile.status}:${profile.refreshing}`);
      return <RNText testID="status">{profile.status}</RNText>;
    }

    await render(
      <MyProfileProvider>
        <Probe />
      </MyProfileProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('status').props.children).toBe('ready'));

    await act(async () => {
      triggerReload();
    });

    // Must remain 'ready' (never reset to 'loading') while refreshing is true.
    expect(screen.getByTestId('status').props.children).toBe('ready');
    expect(statuses).toContain('ready:true');

    await act(async () => {
      resolveSecond({
        data: { id: 'user-123', display_name: 'Jalen', verification_status: 'verified' },
        error: null,
      });
    });

    await waitFor(() => expect(statuses[statuses.length - 1]).toBe('ready:false'));
  });
});
