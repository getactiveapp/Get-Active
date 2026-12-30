import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Badge, Button, Card, Logo, Screen, Text } from '@/components/ui';
import { isDevelopment } from '@/config/env';
import { useSession } from '@/features/auth';
import { useTheme } from '@/theme';

export default function WelcomeScreen() {
  const { spacing } = useTheme();
  const { status, configError, setDevPreview } = useSession();

  return (
    <Screen maxWidth="narrow" contentStyle={styles.content}>
      <View style={[styles.hero, { gap: spacing.md }]}>
        <Logo size={120} />
        <Text variant="display" align="center">
          Get Active
        </Text>
        <Text variant="subheading" color="textMuted" align="center">
          Discover what’s happening on campus.
        </Text>
      </View>

      {status === 'unconfigured' && configError ? (
        <Card accentColor={undefined}>
          <View style={{ gap: spacing.sm }}>
            <Badge label="Setup needed" tone="orange" />
            <Text variant="bodyStrong">Backend not configured</Text>
            <Text color="textMuted">{configError}</Text>
          </View>
        </Card>
      ) : null}

      <View style={{ gap: spacing.md }}>
        <Button label="Create account" onPress={() => router.push('/sign-up')} />
        <Button label="Sign in" variant="outline" onPress={() => router.push('/sign-in')} />
        {isDevelopment ? (
          <Button
            label="Preview app shell (development only)"
            variant="ghost"
            accessibilityHint="Opens the signed-in navigation without an account. Not available in store builds."
            onPress={() => setDevPreview(true)}
          />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { justifyContent: 'space-between' },
  hero: { alignItems: 'center', marginTop: 48 },
});
