import { router } from 'expo-router';
import { Linking, Platform, View } from 'react-native';

import { Button, Card, Screen, Text } from '@/components/ui';
import { DeleteAccountButton } from '@/features/account';
import { useSession } from '@/features/auth';
import { LegalLinks } from '@/features/legal';
import { supportEmail } from '@/config/support';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

import { useAppConfig } from './app-config-provider';

export type GateKind = 'app_locked' | 'update_required';

/** Defaults used when owners leave the text columns in app_config empty. */
export const DEFAULT_GATE_TITLE = "Beta's over, see you at the July launch";
export const DEFAULT_GATE_MESSAGE =
  'Thanks for testing Get Active this spring. Your account and everything in it are saved, and you can pick up where you left off when we launch in July.';
export const DEFAULT_UPDATE_MESSAGE =
  'This version of Get Active is out of date. Update to the newest version to keep going. Your account and data stay just as they are.';

export const DEFAULT_UPDATE_TITLE = 'Please update Get Active';

/**
 * Full-screen gate for the app lock (beta end, maintenance) and the minimum-version check.
 * Owners can change the title and message of both screens in public.app_config.
 * Nobody is signed out and nothing is deleted. Account deletion and data export
 * (Privacy & safety) stay available, as do support and the legal pages.
 */
export function GateScreen({ kind }: { kind: GateKind }) {
  const { colors, spacing } = useTheme();
  const { config, refresh } = useAppConfig();
  const { status, signOut } = useSession();
  const signedIn = status === 'signed_in';
  const email = supportEmail();

  const locked = kind === 'app_locked';
  const title = locked
    ? (config?.gate_title ?? DEFAULT_GATE_TITLE)
    : (config?.update_title ?? DEFAULT_UPDATE_TITLE);
  const body = locked
    ? (config?.gate_message ?? DEFAULT_GATE_MESSAGE)
    : (config?.update_message ?? DEFAULT_UPDATE_MESSAGE);
  const updateUrl =
    Platform.OS === 'ios'
      ? config?.ios_update_url
      : Platform.OS === 'android'
        ? config?.android_update_url
        : null;

  return (
    <Screen scroll>
      <View
        testID={locked ? 'gate-app-locked' : 'gate-update-required'}
        style={{ gap: spacing.lg, paddingTop: spacing.xl }}
      >
        <View
          style={{
            alignSelf: 'flex-start',
            backgroundColor: colors.brandSoft,
            borderRadius: 999,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.xs,
          }}
        >
          <Text variant="caption" style={{ color: colors.brand }}>
            {locked ? 'Get Active' : 'Update required'}
          </Text>
        </View>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        <Card>
          <Text color="textSecondary">{body}</Text>
        </Card>
        {!locked && updateUrl ? (
          <Button
            label="Update Get Active"
            onPress={() => {
              Linking.openURL(updateUrl).catch((e: unknown) =>
                logger.warn('Opening update link failed', e),
              );
            }}
          />
        ) : null}
        <Button label="Check again" variant={locked ? 'primary' : 'outline'} onPress={refresh} />

        <View style={{ gap: spacing.sm }}>
          <Text variant="heading">Need help?</Text>
          {email ? (
            <Button
              label="Email support"
              variant="outline"
              onPress={() => {
                Linking.openURL('mailto:' + email + '?subject=Get%20Active%20support').catch(
                  (e: unknown) => logger.warn('Opening support email failed', e),
                );
              }}
            />
          ) : null}
          <Button
            label="Help & support"
            variant="ghost"
            onPress={() => router.push('/help-support')}
          />
          <LegalLinks />
        </View>

        {signedIn ? (
          <View style={{ gap: spacing.sm }}>
            <Text variant="heading">Your account</Text>
            <Button
              label="Privacy & safety (download my data)"
              variant="outline"
              onPress={() => router.push('/privacy-safety')}
            />
            <DeleteAccountButton />
            <Button label="Sign out" variant="ghost" onPress={() => void signOut()} />
          </View>
        ) : null}
      </View>
    </Screen>
  );
}
