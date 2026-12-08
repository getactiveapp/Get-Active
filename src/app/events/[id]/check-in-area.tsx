import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';

import { Chip } from '@/components/chip';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  currentFix,
  DEFAULT_OPENS_MINUTES,
  DEFAULT_RADIUS_M,
  formatDistance,
  getGeofence,
  OPENS_CHOICES,
  RADIUS_CHOICES,
  removeGeofence,
  requestLocationAccess,
  saveGeofence,
} from '@/features/attendance';
import { authErrorMessage } from '@/features/auth';
import { getEvent, useCampus } from '@/features/events';
import { myOrganizations } from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load(id: string) {
  const [event, fence, managed] = await Promise.all([
    getEvent(id),
    getGeofence(id),
    myOrganizations(),
  ]);
  return { event, fence, managedOrgIds: (managed ?? []).map((o) => o.id) };
}

function pinUrl(lat: number, lon: number, os: string) {
  const ll = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return os === 'ios'
    ? `https://maps.apple.com/?ll=${ll}&q=Check-in%20area`
    : `geo:${ll}?q=${ll}(Check-in%20area)`;
}

/** Hosts set where I'm Here works: a centre (from their phone at the venue) and a radius. */
export default function CheckInAreaScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const data = useQuery(
    id ? `check-in-area:${id}` : null,
    () => load(id ?? ''),
    'We couldn’t load this event.',
  );
  const [center, setCenter] = useState<{
    latitude: number;
    longitude: number;
    accuracy: number | null;
  } | null>(null);
  const [radius, setRadius] = useState<number | null>(null);
  const [opens, setOpens] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (campus.loading || data.status === 'loading' || data.status === 'idle')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { event, fence, managedOrgIds } = data.data;
  const userId = campus.profile?.id;
  const canManage =
    !!event &&
    ((event.created_by === userId && permissions.has('events.manage_own')) ||
      permissions.has('events.manage_any') ||
      Boolean(event.organization_id && managedOrgIds.includes(event.organization_id)));
  if (!event || !canManage) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Hosts only"
        message="Only the event’s host or a University Admin can set its check-in area."
      />
    );
  }

  const point =
    center ??
    (fence ? { latitude: fence.latitude, longitude: fence.longitude, accuracy: null } : null);
  const r = radius ?? fence?.radius_m ?? DEFAULT_RADIUS_M;
  const o = opens ?? fence?.opens_minutes_before ?? DEFAULT_OPENS_MINUTES;
  const dirty = center !== null || radius !== null || opens !== null;

  async function takeCurrentLocation() {
    setBusy('locate');
    setError(null);
    try {
      const access = await requestLocationAccess();
      if (access !== 'granted') {
        setError('Allow location for Get Active (While Using the App) to use your current spot.');
        return;
      }
      const fix = await currentFix();
      if (fix.mocked) {
        setError('Your phone is reporting a simulated location. Turn it off and try again.');
        return;
      }
      setCenter({ latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy });
    } catch (e) {
      logger.warn('Reading location failed', e);
      setError('We couldn’t read your location. Make sure Location is on and try again.');
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!point || !event) return;
    setBusy('save');
    setError(null);
    try {
      await saveGeofence(
        event.id,
        {
          latitude: point.latitude,
          longitude: point.longitude,
          radius_m: r,
          opens_minutes_before: o,
        },
        fence !== null,
      );
      setCenter(null);
      setRadius(null);
      setOpens(null);
      data.reload();
    } catch (e) {
      logger.warn('Saving check-in area failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen edges={['left', 'right']}>
      <Text variant="subheading">{event.title}</Text>
      <Text color="textMuted">
        People who tapped I’m Going can check in with I’m Here when they’re inside this area during
        the check-in window. Stand at the venue and use your current location as the centre.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}

      <Card>
        <View style={{ gap: spacing.sm }}>
          <Text variant="bodyStrong">Centre</Text>
          {point ? (
            <>
              <Text color="textMuted" selectable>
                {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
                {point.accuracy !== null ? ` (±${formatDistance(point.accuracy)})` : ''}
              </Text>
              {point.accuracy !== null && point.accuracy > 50 ? (
                <Notice message="Your GPS is imprecise right now. Step outside and try again for a better centre." />
              ) : null}
              <Button
                label="Check on map"
                variant="ghost"
                size="md"
                fullWidth={false}
                onPress={() =>
                  void Linking.openURL(pinUrl(point.latitude, point.longitude, Platform.OS)).catch(
                    (e: unknown) => {
                      logger.warn('Opening maps failed', e);
                      setError('We couldn’t open a maps app on this phone.');
                    },
                  )
                }
              />
            </>
          ) : (
            <Text color="textMuted">Not set yet.</Text>
          )}
          <Button
            label={point ? 'Use my current location instead' : 'Use my current location'}
            variant="outline"
            loading={busy === 'locate'}
            onPress={() => void takeCurrentLocation()}
          />
        </View>
      </Card>

      <View style={{ gap: spacing.xs }}>
        <Text variant="bodyStrong">Radius</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {RADIUS_CHOICES.map((m) => (
            <Chip
              key={m}
              role="radio"
              label={formatDistance(m)}
              selected={r === m}
              onPress={() => setRadius(m)}
            />
          ))}
        </View>
        <Text variant="caption" color="textMuted">
          Big venues or outdoor fields need a larger radius. GPS indoors can be off by 20–50 m.
        </Text>
      </View>

      <View style={{ gap: spacing.xs }}>
        <Text variant="bodyStrong">I’m Here opens</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {OPENS_CHOICES.map((m) => (
            <Chip
              key={m}
              role="radio"
              label={m === 0 ? 'At the start' : `${m} min before`}
              selected={o === m}
              onPress={() => setOpens(m)}
            />
          ))}
        </View>
        <Text variant="caption" color="textMuted">
          It closes when the event ends. People going get a notification when it opens.
        </Text>
      </View>

      <Button
        label={fence ? 'Save changes' : 'Save check-in area'}
        disabled={!point || (fence !== null && !dirty)}
        loading={busy === 'save'}
        onPress={() => void save()}
      />
      {fence ? (
        <Button
          label="Remove check-in area"
          variant="ghost"
          onPress={() =>
            Alert.alert(
              'Remove the check-in area?',
              'I’m Here stops working for this event. Existing check-ins stay.',
              [
                { text: 'Keep', style: 'cancel' },
                {
                  text: 'Remove',
                  style: 'destructive',
                  onPress: () =>
                    void removeGeofence(event.id)
                      .then(() => router.back())
                      .catch((e: unknown) => setError(authErrorMessage(e))),
                },
              ],
            )
          }
        />
      ) : null}
    </Screen>
  );
}
