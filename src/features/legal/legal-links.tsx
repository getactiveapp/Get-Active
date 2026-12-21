import { router } from 'expo-router';
import { View } from 'react-native';

import { Button } from '@/components/ui';
import { useTheme } from '@/theme';

/** Links to the in-app Privacy Policy, Terms of Use and Refund Policy (sign-up, Privacy & safety). */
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
      <Button
        label="Refund Policy"
        variant="ghost"
        onPress={() => router.push('/legal/refund-policy')}
      />
    </View>
  );
}
