import { StyleSheet, View } from 'react-native';

import { useSession } from '@/features/auth';
import { useTheme } from '@/theme';

import { useAppConfig, useCurrentPathname } from './app-config-provider';
import { GateScreen } from './gate-screen';
import { isGateExemptPath } from './logic';

/**
 * Covers the app with the app-locked or update-required screen when the remote
 * config says so. Sign-in and password recovery are never covered, and legal,
 * support, and Privacy & safety (data export, account deletion) stay reachable.
 * The navigator stays mounted underneath, so nothing is signed out or reset.
 */
export function AppGate({ access }: { access: string }) {
  const { decision } = useAppConfig();
  const { status } = useSession();
  const pathname = useCurrentPathname();
  const { colors } = useTheme();

  if (decision === 'none') return null;
  if (status !== 'signed_in') return null;
  if (access === 'recovery' || access === 'loading') return null;
  if (isGateExemptPath(pathname)) return null;

  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, zIndex: 1000 }]}
      accessibilityViewIsModal
    >
      <GateScreen kind={decision} />
    </View>
  );
}
