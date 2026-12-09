import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { PinPicker, type CampusArea } from '@/components/yard/pin-picker';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  currentFix,
  distanceMeters,
  formatDistance,
  requestLocationAccess,
  type Fix,
} from '@/features/attendance';
import { useCampus } from '@/features/events';
import { usePermissions } from '@/features/rbac';
import {
  campusCheck,
  createMeetupSpot,
  listMeetupSpots,
  setCampusBoundary,
  setMeetupSpotActive,
  yardErrorMessage,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const SPOT_RADII = [25, 50, 100, 200] as const;
const BOUNDARIES = [500, 1000, 1500, 3000, 5000] as const;

async function locate(): Promise<Fix> {
  const access = await requestLocationAccess();
  if (access !== 'granted') {
    throw new Error(
      access === 'services_off'
        ? 'Turn on Location Services first.'
        : 'Allow location access for Get Active first.',
    );
  }
  return currentFix();
}

/**
 * Suggested meetup spots (spec §21 geofencing for The Yard). Everyone sees the list and can check
 * how far they are (on the phone only). University Admins add suggested spots by dropping a pin
 * (no need to be there) inside the campus boundary, and set that boundary. Sellers aren't limited
 * to these: they drop their own pin on campus when they set up a meetup.
 */
export default function YardSpotsScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const canManage = permissions.has('yard.moderate') || permissions.has('moderation.manage');
  const spots = useQuery(
    `yard-spots-all:${canManage}`,
    () => listMeetupSpots(canManage),
    'We couldn’t load the meetup spots.',
  );
  const [fix, setFix] = useState<Fix | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const [radius, setRadius] = useState<number>(50);
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (campus.loading || spots.status === 'idle' || spots.status === 'loading')
    return <LoadingState />;
  if (spots.status === 'error') {
    return (
      <ErrorState message={spots.message} retry={{ label: 'Try again', onPress: spots.reload }} />
    );
  }
  const uni = campus.university;
  const centre =
    uni?.latitude != null && uni.longitude != null
      ? { latitude: uni.latitude, longitude: uni.longitude }
      : null;

  async function findMe() {
    setLocating(true);
    setLocError(null);
    try {
      setFix(await locate());
    } catch (e) {
      logger.warn('Locating for Yard spots failed', e);
      setLocError(e instanceof Error ? e.message : 'We couldn’t get your location.');
    } finally {
      setLocating(false);
    }
  }

  async function run(key: string, fn: () => Promise<void>, success: string) {
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      await fn();
      setDone(success);
      spots.reload();
      campus.reload();
    } catch (e) {
      logger.warn(`Yard spot ${key} failed`, e);
      setError(yardErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const campusArea: CampusArea | null =
    uni && centre
      ? { ...centre, name: uni.short_name ?? uni.name, boundaryM: uni.yard_boundary_m }
      : null;
  const pinCheck = campusArea && pin ? campusCheck(campusArea, campusArea.boundaryM, pin) : null;
  const canAdd = !!pin && !!pinCheck?.ok && name.trim().length >= 3;

  return (
    <Screen edges={['left', 'right']} keyboardAware refreshing={false} onRefresh={spots.reload}>
      <Text color="textMuted">
        Suggested campus spots: busy, well-lit places sellers can pick as a quick option. Sellers
        can also drop their own pin anywhere on campus. Meetups only happen on campus.
      </Text>
      {uni ? (
        <Text variant="caption" color="textMuted">
          Campus boundary: {formatDistance(uni.yard_boundary_m)} from the{' '}
          {uni.short_name ?? uni.name} campus centre.
        </Text>
      ) : null}
      <Button
        label={fix ? 'Update my location' : 'How far am I?'}
        variant="outline"
        loading={locating}
        onPress={() => void findMe()}
      />
      {locError ? <Notice tone="error" message={locError} /> : null}
      {fix ? (
        <Text variant="caption" color="textMuted">
          Location accuracy ±{Math.round(fix.accuracy ?? 0)} m
          {fix.mocked ? ' (mock location detected)' : ''}. Checked on your phone only; nothing is
          saved.
        </Text>
      ) : null}
      {spots.data.length === 0 ? (
        <EmptyState
          icon="location-outline"
          title="No suggested spots yet"
          message={
            canManage
              ? 'Add the first one below by dropping a pin. You don’t have to be there.'
              : 'Your University Admins haven’t added any yet. Sellers can still drop their own pin on campus.'
          }
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {spots.data.map((s) => {
            const d = fix ? Math.round(distanceMeters(s, fix)) : null;
            return (
              <Card key={s.id} style={{ gap: spacing.xs }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                  <Text variant="bodyStrong" style={{ flex: 1 }}>
                    {s.name}
                  </Text>
                  {!s.is_active ? <Badge label="Hidden" tone="neutral" /> : null}
                  {d !== null ? (
                    <Badge
                      label={d <= s.radius_m ? 'You’re here' : formatDistance(d)}
                      tone={d <= s.radius_m ? 'green' : 'dark'}
                    />
                  ) : null}
                </View>
                {s.details ? <Text color="textMuted">{s.details}</Text> : null}
                <Text variant="caption" color="textMuted">
                  Check-in radius {s.radius_m} m
                </Text>
                {canManage ? (
                  <Button
                    label={s.is_active ? 'Hide spot' : 'Show spot'}
                    variant="ghost"
                    size="md"
                    fullWidth={false}
                    loading={busy === `toggle:${s.id}`}
                    onPress={() =>
                      void run(
                        `toggle:${s.id}`,
                        () => setMeetupSpotActive(s.id, !s.is_active),
                        s.is_active ? 'Spot hidden.' : 'Spot shown.',
                      )
                    }
                  />
                ) : null}
              </Card>
            );
          })}
        </View>
      )}
      {canManage ? (
        <Card style={{ gap: spacing.sm }}>
          <Text variant="subheading">Add a suggested spot</Text>
          <Text variant="caption" color="textMuted">
            Drop a pin, search an address or enter coordinates. You don’t need to be there, but the
            pin has to be inside the campus boundary.
          </Text>
          <Input
            label="Name"
            value={name}
            onChangeText={setName}
            maxLength={80}
            placeholder="Student Center main entrance"
          />
          <Input
            label="Details (optional)"
            value={details}
            onChangeText={setDetails}
            maxLength={300}
            placeholder="Lit, staffed desk inside, camera coverage"
          />
          <Text variant="label">Check-in radius</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {SPOT_RADII.map((r) => (
              <Chip
                key={r}
                role="radio"
                label={`${r} m`}
                selected={radius === r}
                onPress={() => setRadius(r)}
              />
            ))}
          </View>
          <PinPicker
            campus={campusArea}
            pin={pin}
            spots={spots.data.map((s) => ({
              id: s.id,
              name: s.name,
              latitude: s.latitude,
              longitude: s.longitude,
            }))}
            onPin={(p) => setPin(p)}
          />
          <Button
            label="Add spot"
            disabled={!canAdd}
            loading={busy === 'add'}
            onPress={() =>
              pin && uni
                ? void run(
                    'add',
                    async () => {
                      await createMeetupSpot({
                        universityId: uni.id,
                        name,
                        details,
                        latitude: pin.latitude,
                        longitude: pin.longitude,
                        radiusM: radius,
                      });
                      setName('');
                      setDetails('');
                      setPin(null);
                    },
                    'Spot added.',
                  )
                : undefined
            }
          />
          <Text variant="subheading">Campus boundary</Text>
          <Text variant="caption" color="textMuted">
            Every meetup pin, suggested spot and check-in must be within this distance of the campus
            centre. Nothing happens off campus.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {BOUNDARIES.map((b) => (
              <Chip
                key={b}
                role="radio"
                label={formatDistance(b)}
                selected={uni?.yard_boundary_m === b}
                disabled={busy !== null}
                onPress={() =>
                  void run(
                    `boundary:${b}`,
                    async () => void (await setCampusBoundary(b)),
                    'Boundary updated.',
                  )
                }
              />
            ))}
          </View>
        </Card>
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      {done ? <Notice tone="success" message={done} /> : null}
    </Screen>
  );
}
