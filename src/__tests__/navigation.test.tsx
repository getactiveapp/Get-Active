import { describe, expect, it } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { routes } from '@/test-utils/routes';

describe('root navigation', () => {
  it('signed-out users land on Welcome with a configuration notice', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Discover what’s happening on campus.')).toBeTruthy();
    expect(screen.getByText('Backend not configured')).toBeTruthy();
    expect(screen.queryByText('HYPE MAN')).toBeNull();
  });

  it('development preview opens the tab shell and can exit back to Welcome', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByText('Preview app shell (development only)'));
    expect(await screen.findByLabelText('Open HYPE MAN, your campus assistant')).toBeTruthy();
    await fireEvent.press(screen.getByText('Profile'));
    await fireEvent.press(await screen.findByText('Exit preview'));
    expect(await screen.findByText('Discover what’s happening on campus.')).toBeTruthy();
  });

  it('sign-up and sign-in explain that this build has no backend', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByText('Create account'));
    expect(await screen.findByText('Accounts can’t be created in this build.')).toBeTruthy();
  });

  it('signed-out users cannot open signed-in screens by URL', async () => {
    await renderRouter(routes, { initialUrl: '/review-accounts' });
    expect(await screen.findByText('Discover what’s happening on campus.')).toBeTruthy();
    expect(screen.queryByText('Verify accounts')).toBeNull();
  });

  it('an auth link with an error shows it and offers sign-in', async () => {
    await renderRouter(routes, {
      initialUrl:
        '/auth-callback?error=access_denied&error_description=Email+link+is+invalid+or+has+expired',
    });
    expect(await screen.findByText('Email link is invalid or has expired')).toBeTruthy();
    expect(screen.getByText('Back to sign in')).toBeTruthy();
  });
});
