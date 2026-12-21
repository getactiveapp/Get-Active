import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Share, View } from 'react-native';

import { Badge, Button, Card, Notice, Screen, Text } from '@/components/ui';
import { DeleteAccountButton } from '@/features/account';
import { LegalLinks } from '@/features/legal';
import { authErrorMessage } from '@/features/auth';
import {
  type AccountStanding,
  type DevicePermission,
  LOCATION_FACTS,
  PERMISSION_COPY,
  type PermissionState,
  SUSPENSION_ALLOWS,
  SUSPENSION_PAUSES,
  exportMyData,
  exportSummary,
  getAccountStanding,
  openAppSettings,
  permissionStateLabel,
  readDevicePermissions,
  suspensionEndText,
} from '@/features/safety';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const ORDER: DevicePermission[] = ['location', 'notifications', 'camera', 'photos'];

const TONE: Record<PermissionState, 'green' | 'neutral' | 'orange' | 'yellow'> = {
  granted: 'green',
  limited: 'yellow',
  denied: 'orange',
  undetermined: 'neutral',
  unavailable: 'neutral',
};

/**
 * Spec §16, §17, §21, §55: what the app can use on this phone and why, what Get Active keeps
 * about location, account standing, blocked members, "Download my data" and account deletion.
 */
export default function PrivacySafetyScreen() {
  const { spacing } = useTheme();
  const standing = useQuery(
    'account-standing',
    getAccountStanding,
    'We couldn’t load your account standing.',
  );
  const [perms, setPerms] = useState<Record<DevicePermission, PermissionState> | null>(null);

  const refresh = useCallback(() => {
    readDevicePermissions()
      .then(setPerms)
      .catch((e) => logger.warn('Reading permissions failed', e));
  }, []);
  useEffect(() => {
    refresh();
    // Coming back from the phone's Settings app shows the new state.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  return (
    <Screen edges={['left', 'right']}>
      {standing.status === 'ready' ? <StandingCard standing={standing.data} /> : null}
      {standing.status === 'error' ? <Notice tone="error" message={standing.message} /> : null}

      <Text variant="subheading">On this phone</Text>
      <Text color="textMuted">
        Get Active only asks when you use a feature that needs it. Saying no never locks you out of
        the app.
      </Text>
      {ORDER.map((k) => (
        <Card key={k}>
          <View style={{ gap: spacing.xs }} testID={`permission-${k}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {PERMISSION_COPY[k].label}
              </Text>
              {perms ? (
                <Badge label={permissionStateLabel(perms[k])} tone={TONE[perms[k]]} />
              ) : null}
            </View>
            <Text variant="caption" color="textMuted">
              {PERMISSION_COPY[k].why}
            </Text>
            {perms && perms[k] === 'denied' ? (
              <>
                <Text variant="caption" color="textMuted">
                  {PERMISSION_COPY[k].ifOff}
                </Text>
                <Button
                  label="Open phone settings"
                  variant="outline"
                  size="md"
                  fullWidth={false}
                  onPress={() => void openAppSettings()}
                />
              </>
            ) : null}
          </View>
        </Card>
      ))}
      {perms && Object.values(perms).some((v) => v === 'granted' || v === 'limited') ? (
        <Button
          label="Turn something off in phone settings"
          variant="ghost"
          onPress={() => void openAppSettings()}
        />
      ) : null}

      <Text variant="subheading">Your location</Text>
      <Card>
        <View style={{ gap: spacing.xs }}>
          {LOCATION_FACTS.map((f) => (
            <Text key={f} variant="caption">
              • {f}
            </Text>
          ))}
        </View>
      </Card>

      <Text variant="subheading">Safety</Text>
      <Text color="textMuted">
        Report a post, member, event or HYPE MAN reply from its ⋯ or Report button. University
        Admins review every report; your name isn’t shown to the person you report. Blocking hides
        you from each other in posts, Friend Finder, The Yard and member-hosted events.
      </Text>
      <Button
        label="Blocked members"
        variant="outline"
        onPress={() => router.push('/blocked-members')}
      />
      <Text variant="caption" color="textMuted">
        If someone is in danger, call 911 or campus police. To talk to someone any time, call or
        text 988.
      </Text>

      <Text variant="subheading">Your data</Text>
      <DownloadData />
      <DeleteAccountButton />

      <Text variant="subheading">Help</Text>
      <Button
        label="Help & support"
        variant="outline"
        onPress={() => router.push('/help-support')}
      />

      <Text variant="subheading">Policies</Text>
      <LegalLinks />
    </Screen>
  );
}

function StandingCard({ standing }: { standing: AccountStanding }) {
  const { spacing } = useTheme();
  if (!standing.suspended && !standing.yardRestricted)
    return (
      <Notice
        tone="success"
        title="Account in good standing"
        message="Nothing is paused on your account."
      />
    );
  return (
    <Card>
      <View style={{ gap: spacing.xs }} testID="account-standing">
        {standing.suspended ? (
          <>
            <Notice
              tone="brand"
              title="Your account is paused"
              message={`${standing.reason ?? 'A University Admin paused your account.'} · ${suspensionEndText(standing.endsAt)}`}
            />
            <Text variant="caption" color="textMuted">
              Paused: {SUSPENSION_PAUSES.join(', ')}.
            </Text>
            <Text variant="caption" color="textMuted">
              Still works: {SUSPENSION_ALLOWS.join(', ')}.
            </Text>
          </>
        ) : null}
        {standing.yardRestricted ? (
          <Text variant="caption" color="textMuted">
            Your access to The Yard is paused. Details are in My Yard.
          </Text>
        ) : null}
      </View>
    </Card>
  );
}

function DownloadData() {
  const { spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ section: string; count: number }[] | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const data = await exportMyData();
      setSummary(exportSummary(data));
      await Share.share({
        title: 'My Get Active data',
        message: JSON.stringify(data, null, 2),
      });
    } catch (e) {
      logger.warn('Data export failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="bodyStrong">Download my data</Text>
        <Text variant="caption" color="textMuted">
          A copy of what Get Active keeps about you (profile, events, check-ins, posts, HYPE MAN
          chats, The Yard, memberships, reports you made, settings) as a JSON file you can save or
          send to yourself. Other members’ private details aren’t included. Up to 5 a day.
        </Text>
        {error ? <Notice tone="error" message={error} /> : null}
        {summary ? (
          <Text variant="caption" color="textMuted" testID="export-summary">
            Included: {summary.map((s) => `${s.section} (${s.count})`).join(', ') || 'your account'}
          </Text>
        ) : null}
        <Button
          label="Download my data"
          variant="outline"
          loading={busy}
          onPress={() => void download()}
        />
      </View>
    </Card>
  );
}
