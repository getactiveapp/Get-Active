import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router } from 'expo-router';
import { Pressable } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useCallback, useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AutoCheckInSync } from '@/components/auto-check-in-sync';
import { useRecordActivity } from '@/features/admin';
import { AppConfigProvider, AppGate } from '@/features/app-config';
import { SessionProvider, resolveAccess, useSession, type ProfileGate } from '@/features/auth';
import { NotificationBanner, NotificationsProvider } from '@/features/notifications';
import { MyProfileProvider, useMyProfile } from '@/features/profile';
import { PushSync } from '@/features/push';
import { logger } from '@/lib/logger';
import { SplashOverlay } from '@/features/splash/splash-overlay';
import { Text } from '@/components/ui';
import { ThemeProvider, useTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync();

export { ErrorBoundary } from '@/components/error-boundary';

function goBackSafely() {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace('/');
  }
}

function SafeHeaderBackButton() {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={10}
      onPress={goBackSafely}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingRight: 8 }}
    >
      <Ionicons name="chevron-back" size={22} color={colors.text} />
      <Text variant="bodyStrong">Back</Text>
    </Pressable>
  );
}

function RootNavigator() {
  const { status, devPreview, recovery } = useSession();
  const profile = useMyProfile();
  const { colors, scheme } = useTheme();
  // Cold-start splash: the native splash stays up until the animated overlay is laid out on top of
  // the app, so there is no flash between them.
  const [splashShown, setSplashShown] = useState(false);
  const onSplashShown = useCallback(() => setSplashShown(true), []);

  const gate: ProfileGate =
    profile.status === 'ready'
      ? { status: 'ready', verification: profile.profile.verification_status }
      : { status: profile.status };
  const access = resolveAccess({ status, devPreview, recovery, profile: gate });

  // The window behind the app (visible while the keyboard resizes it) matches the theme.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch((e: unknown) =>
      logger.warn('Could not set the window background color', e),
    );
  }, [colors.background]);

  useEffect(() => {
    if (access !== 'loading' && splashShown) void SplashScreen.hideAsync();
  }, [access, splashShown]);

  // Daily "active member" signal for university analytics (date only; migration 4100).
  useRecordActivity(access === 'app' && status === 'signed_in');

  // Keep the native splash screen up while the session and profile load.
  if (access === 'loading') return null;

  const app = access === 'app';

  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <AutoCheckInSync />
      <PushSync />
      <NotificationBanner />
      <Stack
        screenOptions={{
          headerShown: false,
          headerShadowVisible: false,
          headerTintColor: colors.text,
          headerStyle: { backgroundColor: colors.background },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Protected guard={app}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="hype-man"
            options={{ presentation: 'modal', headerShown: true, title: 'HYPE MAN' }}
          />
          <Stack.Screen
            name="edit-profile"
            options={{ headerShown: true, title: 'Edit profile' }}
          />
          <Stack.Screen
            name="active-member"
            options={{ headerShown: true, title: 'Active Member' }}
          />
          <Stack.Screen
            name="review-accounts"
            options={{ headerShown: true, title: 'Verify accounts' }}
          />
          <Stack.Screen
            name="review-applications"
            options={{ headerShown: true, title: 'Active Member applications' }}
          />
          <Stack.Screen
            name="review-organization-contacts"
            options={{ headerShown: true, title: 'Organization contact details' }}
          />
          <Stack.Screen
            name="notifications"
            options={{ headerShown: true, title: 'Notifications' }}
          />
          <Stack.Screen
            name="notification-settings"
            options={{ headerShown: true, title: 'Notification settings' }}
          />
          <Stack.Screen name="interests" options={{ headerShown: true, title: 'Interests' }} />
          <Stack.Screen name="search" options={{ headerShown: true, title: 'Search' }} />
          <Stack.Screen name="members/[id]" options={{ headerShown: true, title: 'Profile' }} />
          <Stack.Screen name="events/[id]/index" options={{ headerShown: true, title: 'Event' }} />
          <Stack.Screen
            name="events/[id]/edit"
            options={{ headerShown: true, title: 'Edit event' }}
          />
          <Stack.Screen name="events/new" options={{ headerShown: true, title: 'Host an event' }} />
          <Stack.Screen
            name="events/[id]/here"
            options={{ headerShown: true, title: 'I’m Here' }}
          />
          <Stack.Screen
            name="events/[id]/check-in-area"
            options={{ headerShown: true, title: 'Check-in area' }}
          />
          <Stack.Screen
            name="events/[id]/manual-check-in"
            options={{ headerShown: true, title: 'Check in without location' }}
          />
          <Stack.Screen
            name="review-manual-check-ins"
            options={{ headerShown: true, title: 'Manual check-ins' }}
          />
          <Stack.Screen
            name="events/[id]/attendance"
            options={{ headerShown: true, title: 'Attendance' }}
          />
          <Stack.Screen
            name="attendance"
            options={{ headerShown: true, title: 'Attendance history' }}
          />
          <Stack.Screen name="events/mine" options={{ headerShown: true, title: 'Your events' }} />
          <Stack.Screen
            name="organizations/index"
            options={{ headerShown: true, title: 'Organizations' }}
          />
          <Stack.Screen
            name="organizations/new"
            options={{ headerShown: true, title: 'New organization' }}
          />
          <Stack.Screen
            name="organizations/[id]/index"
            options={{ headerShown: true, title: 'Organization' }}
          />
          <Stack.Screen
            name="organizations/[id]/edit"
            options={{ headerShown: true, title: 'Edit organization' }}
          />
          <Stack.Screen
            name="organizations/[id]/officers"
            options={{ headerShown: true, title: 'Officers' }}
          />
          <Stack.Screen
            name="organizations/[id]/analytics"
            options={{ headerShown: true, title: 'Organization analytics' }}
          />
          <Stack.Screen name="posts/new" options={{ headerShown: true, title: 'Post an update' }} />
          <Stack.Screen name="posts/[id]/index" options={{ headerShown: true, title: 'Post' }} />
          <Stack.Screen
            name="posts/[id]/share"
            options={{ headerShown: true, title: 'Share with connections' }}
          />
          <Stack.Screen name="report" options={{ headerShown: true, title: 'Report' }} />
          <Stack.Screen name="yard/new" options={{ headerShown: true, title: 'New listing' }} />
          <Stack.Screen name="yard/mine" options={{ headerShown: true, title: 'My Yard' }} />
          <Stack.Screen
            name="yard/spots"
            options={{ headerShown: true, title: 'Campus meetup spots' }}
          />
          <Stack.Screen name="yard/review" options={{ headerShown: true, title: 'Yard review' }} />
          <Stack.Screen name="yard/[id]/index" options={{ headerShown: true, title: 'Listing' }} />
          <Stack.Screen
            name="yard/[id]/edit"
            options={{ headerShown: true, title: 'Edit listing' }}
          />
          <Stack.Screen
            name="yard/[id]/report"
            options={{ headerShown: true, title: 'Report listing' }}
          />
          <Stack.Screen name="yard/offers/[id]" options={{ headerShown: true, title: 'Meetup' }} />
          <Stack.Screen
            name="friend-finder/index"
            options={{ headerShown: true, title: 'Matches' }}
          />
          <Stack.Screen
            name="friend-finder/invite"
            options={{ headerShown: true, title: 'Invite to an event' }}
          />
          <Stack.Screen name="next-door/[id]" />
          <Stack.Screen name="next-door/events/[id]" />
          <Stack.Screen
            name="next-door/manage/index"
            options={{ headerShown: true, title: 'Next Door schools' }}
          />
          <Stack.Screen
            name="next-door/manage/school"
            options={{ headerShown: true, title: 'Nearby school' }}
          />
          <Stack.Screen
            name="next-door/manage/listings"
            options={{ headerShown: true, title: 'Event listings' }}
          />
          <Stack.Screen
            name="next-door/manage/listing"
            options={{ headerShown: true, title: 'Event listing' }}
          />
          <Stack.Screen
            name="friend-finder/settings"
            options={{ headerShown: true, title: 'Friend Finder settings' }}
          />
          <Stack.Screen
            name="blocked-members"
            options={{ headerShown: true, title: 'Blocked members' }}
          />
          <Stack.Screen name="review-reports" options={{ headerShown: true, title: 'Reports' }} />
          <Stack.Screen
            name="posts/[id]/edit"
            options={{ headerShown: true, title: 'Edit post' }}
          />
          <Stack.Screen
            name="analytics"
            options={{ headerShown: true, title: 'Event analytics' }}
          />
          <Stack.Screen
            name="admin/analytics"
            options={{ headerShown: true, title: 'University analytics' }}
          />
          <Stack.Screen
            name="admin/moderation"
            options={{ headerShown: true, title: 'Moderation hub' }}
          />
          <Stack.Screen
            name="admin/post-review"
            options={{ headerShown: true, title: 'Posts waiting for review' }}
          />
          <Stack.Screen
            name="admin/members/index"
            options={{ headerShown: true, title: 'Members and roles' }}
          />
          <Stack.Screen
            name="admin/members/[id]"
            options={{ headerShown: true, title: 'Member' }}
          />
          <Stack.Screen
            name="admin/university"
            options={{ headerShown: true, title: 'Campus and settings' }}
          />
          <Stack.Screen
            name="admin/email-rules"
            options={{ headerShown: true, title: 'Email rules' }}
          />
          <Stack.Screen name="admin/events" options={{ headerShown: true, title: 'All events' }} />
          <Stack.Screen name="admin/alumni" options={{ headerShown: true, title: 'Alumni' }} />
          <Stack.Screen
            name="admin/announcements"
            options={{ headerShown: true, title: 'Announcements' }}
          />
          <Stack.Screen
            name="announcements/index"
            options={{ headerShown: true, title: 'Announcements' }}
          />
          <Stack.Screen
            name="announcements/[id]"
            options={{ headerShown: true, title: 'Announcement' }}
          />
          <Stack.Screen name="alumni/index" options={{ headerShown: true, title: 'Alumni' }} />
          <Stack.Screen
            name="alumni/profile"
            options={{ headerShown: true, title: 'Your alumni profile' }}
          />
          <Stack.Screen
            name="alumni/network"
            options={{ headerShown: true, title: 'Alumni Network' }}
          />
          <Stack.Screen
            name="alumni/active-alum"
            options={{ headerShown: true, title: 'Active Alum' }}
          />
          <Stack.Screen name="admin/audit" options={{ headerShown: true, title: 'Audit log' }} />
          <Stack.Screen
            name="admin/suspensions"
            options={{ headerShown: true, title: 'Paused accounts' }}
          />
          <Stack.Screen
            name="privacy-safety"
            options={{ headerShown: true, title: 'Privacy & safety' }}
          />
        </Stack.Protected>
        <Stack.Protected guard={access === 'account'}>
          <Stack.Screen name="account-status" />
        </Stack.Protected>
        <Stack.Protected guard={access === 'recovery' || access === 'account' || app}>
          <Stack.Screen
            name="update-password"
            options={{ headerShown: access !== 'recovery', title: 'Change password' }}
          />
        </Stack.Protected>
        <Stack.Protected guard={access === 'auth'}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        {/* Privacy Policy, Terms and Refund Policy must be readable signed in or out (store review, §55). */}
        <Stack.Screen
          name="legal/privacy"
          options={{
            headerShown: true,
            title: 'Privacy Policy',
            headerBackVisible: false,
            headerLeft: () => <SafeHeaderBackButton />,
          }}
        />
        <Stack.Screen
          name="legal/terms"
          options={{
            headerShown: true,
            title: 'Terms of Use',
            headerBackVisible: false,
            headerLeft: () => <SafeHeaderBackButton />,
          }}
        />
        <Stack.Screen
          name="legal/refund-policy"
          options={{
            headerShown: true,
            title: 'Refund Policy',
            headerBackVisible: false,
            headerLeft: () => <SafeHeaderBackButton />,
          }}
        />
        <Stack.Screen
          name="help-support"
          options={{
            headerShown: true,
            title: 'Help & support',
            headerBackVisible: false,
            headerLeft: () => <SafeHeaderBackButton />,
          }}
        />
      </Stack>
      <AppGate access={access} />
      <SplashOverlay onShown={onSplashShown} />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <MyProfileProvider>
            <AppConfigProvider>
              <NotificationsProvider>
                <RootNavigator />
              </NotificationsProvider>
            </AppConfigProvider>
          </MyProfileProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
