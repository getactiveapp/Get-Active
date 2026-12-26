import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme';
import type { Notification } from '@/types/database';

import { NotificationBannerView } from '../notification-banner';

const sampleNotification: Notification = {
  id: '11111111-2222-4333-8444-555555555555',
  user_id: '22222222-2222-4333-8444-555555555555',
  university_id: '33333333-2222-4333-8444-555555555555',
  category: 'yard',
  title: 'You’ve been outbid: Campus Bike',
  body: 'The top bid is now $45.00.',
  data: { route: '/yard/44444444-2222-4333-8444-555555555555' },
  read_at: null,
  created_at: '2026-12-25T20:00:00Z',
};

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

describe('NotificationBannerView', () => {
  it('renders title and body and responds to tap and dismiss', async () => {
    const onPress = jest.fn();
    const onDismiss = jest.fn();

    await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <ThemeProvider scheme="light">
          <NotificationBannerView
            notification={sampleNotification}
            onPress={onPress}
            onDismiss={onDismiss}
          />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    expect(screen.getByText('You’ve been outbid: Campus Bike')).toBeTruthy();
    expect(screen.getByText('The top bid is now $45.00.')).toBeTruthy();

    fireEvent.press(
      screen.getByLabelText(
        'Notification: You’ve been outbid: Campus Bike. The top bid is now $45.00.',
      ),
    );
    expect(onPress).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByLabelText('Dismiss notification'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
