import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

import { canSeeDashboard } from '@/features/admin';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { useResponsive, useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

function tabIcon(active: IconName, inactive: IconName) {
  function TabIcon({
    color,
    focused,
    size,
  }: {
    color: ColorValue;
    focused: boolean;
    size: number;
  }) {
    return <Ionicons name={focused ? active : inactive} size={size} color={color as string} />;
  }
  return TabIcon;
}

export default function TabsLayout() {
  const { colors, scheme } = useTheme();
  const { width, isWide, isCompact } = useResponsive();
  const profile = useMyProfile();
  const perms = usePermissions();
  // UI only: the dashboard's data is permission-checked by the server.
  const showDashboard =
    perms.status === 'ready' &&
    canSeeDashboard(profile.status === 'ready' ? profile.profile.account_type : null, (p) =>
      perms.permissions.has(p),
    );

  // Center tab items on wide screens (iPads & laptops) instead of stretching across 1440px.
  const wideBarPadding = isWide ? Math.max(24, Math.round((width - 680) / 2)) : 0;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Themed background behind every tab, including bare loading/empty states (Phase 14).
        sceneStyle: { backgroundColor: colors.background },
        tabBarActiveTintColor: colors.tabIconActive,
        tabBarInactiveTintColor: colors.tabIconInactive,
        tabBarLabelPosition: isWide ? 'beside-icon' : 'below-icon',
        tabBarStyle: {
          backgroundColor: colors.tabBar,
          borderTopColor: scheme === 'light' ? colors.border : colors.tabBar,
          paddingHorizontal: wideBarPadding,
        },
        tabBarLabelStyle: {
          fontWeight: '600',
          ...(isCompact ? { fontSize: 11 } : {}),
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarIcon: tabIcon('home', 'home-outline') }}
      />
      <Tabs.Screen
        name="events"
        options={{
          title: 'Events',
          // The Home + button replaced the Events tab, so hide the button only. The route stays
          // registered (not `href: null`) so Home's "All events" link, notifications and
          // "Browse events" buttons can still open /events. `display: 'none'` takes the item
          // out of the row, so the remaining tabs space out evenly.
          tabBarItemStyle: { display: 'none' },
          tabBarIcon: tabIcon('calendar', 'calendar-outline'),
        }}
      />
      <Tabs.Screen
        name="social"
        options={{ title: 'Social', tabBarIcon: tabIcon('people', 'people-outline') }}
      />
      <Tabs.Screen
        name="yard"
        options={{ title: 'The Yard', tabBarIcon: tabIcon('storefront', 'storefront-outline') }}
      />
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Dashboard',
          // Hide the button (not the route): `href: null` while permissions load would bounce a
          // cold-start link to /dashboard back to Home. The screen itself refuses other roles.
          tabBarItemStyle: showDashboard ? undefined : { display: 'none' },
          tabBarIcon: tabIcon('speedometer', 'speedometer-outline'),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: tabIcon('person-circle', 'person-circle-outline'),
        }}
      />
    </Tabs>
  );
}
