import { describe, expect, it, jest } from '@jest/globals';
import { AuthApiError } from '@supabase/supabase-js';

import { resolveAccess } from '../access';
import { authErrorMessage } from '../errors';
import { parseAuthCallback } from '../redirect';

jest.mock('expo-linking', () => ({ createURL: (path: string) => `getactive-dev://${path}` }));

describe('resolveAccess', () => {
  const ready = (verification: 'unverified' | 'pending' | 'verified' | 'rejected') =>
    ({ status: 'ready', verification }) as const;

  it('signed-out and unconfigured users see auth screens (dev preview opens the shell)', () => {
    for (const status of ['signed_out', 'unconfigured'] as const) {
      expect(
        resolveAccess({ status, devPreview: false, recovery: false, profile: { status: 'idle' } }),
      ).toBe('auth');
      expect(
        resolveAccess({ status, devPreview: true, recovery: false, profile: { status: 'idle' } }),
      ).toBe('app');
    }
  });

  it('waits for the session and the profile', () => {
    expect(
      resolveAccess({
        status: 'loading',
        devPreview: false,
        recovery: false,
        profile: { status: 'idle' },
      }),
    ).toBe('loading');
    expect(
      resolveAccess({
        status: 'signed_in',
        devPreview: false,
        recovery: false,
        profile: { status: 'loading' },
      }),
    ).toBe('loading');
  });

  it('only verified members reach the app', () => {
    expect(
      resolveAccess({
        status: 'signed_in',
        devPreview: false,
        recovery: false,
        profile: ready('verified'),
      }),
    ).toBe('app');
    for (const v of ['unverified', 'pending', 'rejected'] as const) {
      expect(
        resolveAccess({
          status: 'signed_in',
          devPreview: false,
          recovery: false,
          profile: ready(v),
        }),
      ).toBe('account');
    }
    expect(
      resolveAccess({
        status: 'signed_in',
        devPreview: false,
        recovery: false,
        profile: { status: 'error' },
      }),
    ).toBe('account');
    expect(
      resolveAccess({
        status: 'signed_in',
        devPreview: false,
        recovery: false,
        profile: { status: 'missing' },
      }),
    ).toBe('account');
  });

  it('a recovery session only allows setting a new password', () => {
    expect(
      resolveAccess({
        status: 'signed_in',
        devPreview: true,
        recovery: true,
        profile: ready('verified'),
      }),
    ).toBe('recovery');
  });
});

describe('parseAuthCallback', () => {
  it('reads PKCE codes, token hashes and errors', () => {
    expect(parseAuthCallback({ code: 'abc' })).toEqual({ kind: 'code', code: 'abc' });
    expect(parseAuthCallback({ token_hash: 'h', type: 'recovery' })).toEqual({
      kind: 'token_hash',
      tokenHash: 'h',
      type: 'recovery',
    });
    expect(
      parseAuthCallback({ error: 'access_denied', error_description: 'Email+link+is+invalid' }),
    ).toEqual({
      kind: 'error',
      message: 'Email link is invalid',
    });
    expect(parseAuthCallback({ token_hash: 'h', type: 'magiclink-evil' })).toEqual({
      kind: 'invalid',
    });
    expect(parseAuthCallback({})).toEqual({ kind: 'invalid' });
  });
});

describe('authErrorMessage', () => {
  const err = (code: string, status = 400, message = 'x') =>
    new AuthApiError(message, status, code);

  it('maps Supabase Auth codes to actionable messages', () => {
    expect(authErrorMessage(err('invalid_credentials'))).toMatch(/don’t match/);
    expect(authErrorMessage(err('email_not_confirmed'))).toMatch(/Confirm your email/);
    expect(authErrorMessage(err('over_email_send_rate_limit', 429))).toMatch(/Too many/);
    expect(authErrorMessage(err('otp_expired'))).toMatch(/expired/);
    expect(authErrorMessage(err('weak_password'))).toMatch(/stronger/);
  });

  it('explains database sign-up refusals instead of a raw error', () => {
    expect(
      authErrorMessage(err('unexpected_failure', 500, 'Database error saving new user')),
    ).toMatch(/email matches your account type/);
  });

  it('keeps unknown messages and maps permission errors', () => {
    expect(authErrorMessage(err('something_new', 400, 'Brand new error'))).toBe('Brand new error');
    expect(authErrorMessage({ code: '42501', message: 'denied', details: '', hint: '' })).toMatch(
      /permission/,
    );
    expect(authErrorMessage(new Error('Network request failed'))).toMatch(/connection/);
  });
});
