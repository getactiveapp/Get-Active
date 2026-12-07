import { describe, expect, it } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import RootLayout from '@/app/_layout';
import AuthLayout from '@/app/(auth)/_layout';
import SignIn from '@/app/(auth)/sign-in';
import SignUp from '@/app/(auth)/sign-up';
import Welcome from '@/app/(auth)/welcome';
import TabsLayout from '@/app/(tabs)/_layout';
import Events from '@/app/(tabs)/events';
import Home from '@/app/(tabs)/index';
import Profile from '@/app/(tabs)/profile';
import Social from '@/app/(tabs)/social';
import Yard from '@/app/(tabs)/yard';
import HypeMan from '@/app/hype-man';

// Without EXPO_PUBLIC_SUPABASE_* the app must start, show a clear setup message,
// and keep the signed-in area behind the auth guard.
const routes = {
  _layout: RootLayout,
  '(auth)/_layout': AuthLayout,
  '(auth)/welcome': Welcome,
  '(auth)/sign-in': SignIn,
  '(auth)/sign-up': SignUp,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': Home,
  '(tabs)/events': Events,
  '(tabs)/social': Social,
  '(tabs)/yard': Yard,
  '(tabs)/profile': Profile,
  'hype-man': HypeMan,
};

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
    expect(await screen.findByText('Your campus assistant')).toBeTruthy();
    await fireEvent.press(screen.getByText('Profile'));
    await fireEvent.press(await screen.findByText('Exit preview'));
    expect(await screen.findByText('Discover what’s happening on campus.')).toBeTruthy();
  });
});
