import Constants from 'expo-constants';
import { useState } from 'react';
import { Linking, View } from 'react-native';

import { Button, Card, Notice, Screen, Text } from '@/components/ui';
import { supportEmail, supportUrl } from '@/config/support';
import { LegalLinks } from '@/features/legal';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

/** Help & support (Phase 15): how to reach the Get Active team, plus report and policy pointers. */
export default function HelpSupportScreen() {
  const { spacing } = useTheme();
  const email = supportEmail();
  const url = supportUrl();
  const [error, setError] = useState<string | null>(null);
  const version = Constants.expoConfig?.version ?? '';

  const open = (target: string) => {
    setError(null);
    Linking.openURL(target).catch((e: unknown) => {
      logger.warn('Opening support link failed', e);
      setError('Couldn’t open that on this phone.');
    });
  };

  return (
    <Screen scroll>
      <Text variant="title" accessibilityRole="header">
        Help & support
      </Text>
      <Card>
        <View style={{ gap: spacing.sm }}>
          <Text variant="bodyStrong">Contact Get Active</Text>
          {email ? (
            <>
              <Text color="textMuted">Questions, problems or feedback: email {email}.</Text>
              <Button
                label="Email support"
                onPress={() => open('mailto:' + email + '?subject=Get%20Active%20support')}
              />
            </>
          ) : (
            <Text color="textMuted">Support contact coming soon.</Text>
          )}
          {url ? (
            <Button label="Support website" variant="outline" onPress={() => open(url)} />
          ) : null}
          {error ? <Notice tone="error" message={error} /> : null}
        </View>
      </Card>

      <Text variant="subheading">Report something</Text>
      <Text color="textMuted">
        To report a post, member, event, Yard listing or HYPE MAN reply, use its ⋯ or Report button.
        University Admins review every report.
      </Text>

      <Text variant="subheading">Policies</Text>
      <LegalLinks />
      {version ? (
        <Text variant="caption" color="textMuted">
          Get Active version {version}
        </Text>
      ) : null}
    </Screen>
  );
}
