import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { routes } from '@/test-utils/routes';

// Signed-in session whose profile verification we control per test.
let mockProfile: Record<string, unknown> = {};
const mockPermissions: { permission: string }[] = [];

jest.mock('@/lib/supabase', () => {
  const session = { user: { id: 'u1' }, access_token: 't', refresh_token: 'r' };
  return {
    supabase: {
      from: () => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => Promise.resolve({ data: mockProfile, error: null }),
        };
        return chain;
      },
      rpc: () => Promise.resolve({ data: mockPermissions, error: null }),
      auth: {
        getSession: () => Promise.resolve({ data: { session }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      },
    },
    startAuthAutoRefresh: () => () => undefined,
  };
});

const base = {
  id: 'u1',
  university_id: 'csu',
  display_name: 'Pat Prof',
  username: null,
  avatar_path: null,
  bio: '',
  job_title: 'Professor',
  graduation_year: null,
  verified_at: null,
  verification_note: null,
  created_at: '',
  updated_at: '',
};

describe('signed-in account gate', () => {
  beforeEach(() => {
    mockPermissions.length = 0;
  });

  it('pending faculty see the review explanation, not the app', async () => {
    mockProfile = { ...base, account_type: 'faculty', verification_status: 'pending' };
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Verification in review')).toBeTruthy();
    expect(screen.getByText(/A University Admin is confirming your Faculty role/)).toBeTruthy();
    expect(screen.getByText('Delete account')).toBeTruthy();
    expect(screen.queryByText('Your campus assistant')).toBeNull();
  });

  it('rejected accounts see the reviewer note', async () => {
    mockProfile = {
      ...base,
      account_type: 'alumni',
      verification_status: 'rejected',
      verification_note: 'We could not match your graduation record.',
    };
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('We could not match your graduation record.')).toBeTruthy();
  });

  it('verified members reach the tabs and cannot open admin review by URL', async () => {
    mockProfile = { ...base, account_type: 'faculty', verification_status: 'verified' };
    mockPermissions.push({ permission: 'posts.create' });
    await renderRouter(routes, { initialUrl: '/review-accounts' });
    expect(await screen.findByText('Only University Admins can verify accounts.')).toBeTruthy();
  });
});
