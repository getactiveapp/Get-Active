import { router } from 'expo-router';
import { View } from 'react-native';

import { Button } from '@/components/ui';
import { useTheme } from '@/theme';

/** Links to the in-app Privacy Policy and Terms of Use (sign-up, Privacy & safety). */
export function LegalLinks() {
  const { spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      <Button
        label="Privacy Policy"
        variant="ghost"
        onPress={() => router.push('/legal/privacy')}
      />
      <Button label="Terms of Use" variant="ghost" onPress={() => router.push('/legal/terms')} />
    </View>
  );
}
