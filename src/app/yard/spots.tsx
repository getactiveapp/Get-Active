import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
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
  MAX_ACCURACY_M,
  currentFix,
  distanceMeters,
  formatDistance,
  requestLocationAccess,
  type Fix,
} from '@/features/attendance';
import { useCampus } from '@/features/events';
import { usePermissions } from '@/features/rbac';
import {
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
 * Safe meetup spots (spec §21 geofencing for The Yard). Everyone sees the list and can check how
 * far they are (on the phone only). University Admins add spots where they stand, inside the
 * campus boundary, and set that boundary.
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

  const fixUsable = fix && !fix.mocked && fix.accuracy !== null && fix.accuracy <= MAX_ACCURACY_M;
  const fromCentre = fix && centre ? Math.round(distanceMeters(centre, fix)) : null;

  return (
    <Screen edges={['left', 'right']} keyboardAware refreshing={false} onRefresh={spots.reload}>
      <Text color="textMuted">
        Meet at one of these busy, well-lit campus spots. Sellers pick one when they accept an
        offer, and both of you can check in with “I’m at the spot” when you arrive.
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
          title="No safe meetup spots yet"
          message={
            canManage
              ? 'Add the first one below while you stand at it.'
              : 'Your University Admins haven’t added any yet.'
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
                      tone={d <= s.radius_m ? 'green' : 'blue'}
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
          <Text variant="subheading">Add a spot where you’re standing</Text>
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
          {fix ? (
            <Text variant="caption" color={fixUsable ? 'textMuted' : 'danger'}>
              {fixUsable
                ? `Using your location (±${Math.round(fix.accuracy ?? 0)} m${fromCentre !== null ? `, ${formatDistance(fromCentre)} from the campus centre` : ''}).`
                : `Your location isn’t precise enough (needs ±${MAX_ACCURACY_M} m, no mock location). Update it and try again.`}
            </Text>
          ) : (
            <Text variant="caption" color="textMuted">
              Tap “How far am I?” above at the spot to use your location. No map picker: spots are
              set where you stand.
            </Text>
          )}
          <Button
            label="Add spot"
            disabled={!fixUsable || name.trim().length < 3}
            loading={busy === 'add'}
            onPress={() =>
              fix && uni
                ? void run(
                    'add',
                    async () => {
                      await createMeetupSpot({
                        universityId: uni.id,
                        name,
                        details,
                        latitude: fix.latitude,
                        longitude: fix.longitude,
                        radiusM: radius,
                      });
                      setName('');
                      setDetails('');
                    },
                    'Spot added.',
                  )
                : undefined
            }
          />
          <Text variant="subheading">Campus boundary</Text>
          <Text variant="caption" color="textMuted">
            Meetup spots must be within this distance of the campus centre.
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
