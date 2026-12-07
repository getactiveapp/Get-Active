import { router, Stack } from 'expo-router';

import { EmptyState, Screen } from '@/components/ui';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <Screen scroll={false}>
        <EmptyState
          icon="compass-outline"
          title="Page not found"
          message="That link doesn’t go anywhere in Get Active."
          action={{ label: 'Go home', onPress: () => router.replace('/') }}
        />
      </Screen>
    </>
  );
}
