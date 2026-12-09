import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { DateTimeField } from '@/components/date-time-field';
import { PinPicker, type CampusArea } from '@/components/yard/pin-picker';
import { Button, Input, Notice, Text } from '@/components/ui';
import { DEFAULT_PIN_RADIUS_M, PIN_RADII, YARD, campusCheck, type LatLng } from '@/features/yard';
import { useTheme } from '@/theme';
import type { YardMeetupSpot } from '@/types/database';

export type { CampusArea };

function defaultMeetup(now = Date.now()): Date {
  const hour = 3600_000;
  return new Date(Math.ceil((now + hour) / (30 * 60_000)) * 30 * 60_000);
}

export interface MeetupPlan {
  /** Set when the seller picked one of the campus's suggested spots. */
  spotId: string | null;
  /** Set when the seller dropped their own pin. */
  pin: { latitude: number; longitude: number; place: string; radiusM: number } | null;
  at: Date;
}

/**
 * The seller sets where and when to meet when accepting. They drop a pin on the map (or enter an
 * address or coordinates) anywhere on campus; the campus's suggested spots are optional quick
 * picks. Admins aren't part of the exchange. Nothing off campus is accepted, here or in the
 * database (migration 3900).
 */
export function MeetupPlanner({
  campus,
  spots,
  defaultSpotId,
  timeZone,
  busy,
  onConfirm,
  onCancel,
}: {
  campus: CampusArea | null;
  spots: readonly YardMeetupSpot[];
  defaultSpotId: string | null;
  timeZone: string;
  busy: boolean;
  onConfirm: (plan: MeetupPlan) => void;
  onCancel: () => void;
}) {
  const { spacing } = useTheme();
  const preset = spots.find((s) => s.id === defaultSpotId) ?? null;
  const [spotId, setSpotId] = useState<string | null>(preset?.id ?? null);
  const [pin, setPin] = useState<LatLng | null>(
    preset ? { latitude: preset.latitude, longitude: preset.longitude } : null,
  );
  const [focus, setFocus] = useState<LatLng | null>(null);
  const [place, setPlace] = useState('');
  const [radiusM, setRadiusM] = useState<number>(DEFAULT_PIN_RADIUS_M);
  const [at, setAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = campus && pin ? campusCheck(campus, campus.boundaryM, pin) : null;

  function pickSpot(s: YardMeetupSpot) {
    const p = { latitude: s.latitude, longitude: s.longitude };
    setSpotId(s.id);
    setPin(p);
    setFocus({ ...p });
    setError(null);
  }

  function confirm() {
    const when = at ?? defaultMeetup();
    const ms = when.getTime() - Date.now();
    if (!pin) {
      setError('Drop a pin on the map where you’ll meet on campus, or pick a suggested spot.');
      return;
    }
    if (check && !check.ok) {
      setError(check.message);
      return;
    }
    if (!spotId && (place.trim().length < 3 || place.trim().length > 80)) {
      setError('Name the meetup place in 3 to 80 characters, like “Library front steps”.');
      return;
    }
    if (ms < YARD.meetupMinMinutes * 60_000 || ms > YARD.meetupMaxDays * 86_400_000) {
      setError(
        `Pick a time from ${YARD.meetupMinMinutes} minutes to ${YARD.meetupMaxDays} days from now.`,
      );
      return;
    }
    setError(null);
    onConfirm({
      spotId,
      pin: spotId
        ? null
        : { latitude: pin.latitude, longitude: pin.longitude, place: place.trim(), radiusM },
      at: when,
    });
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="label">Where on campus?</Text>
      <Text variant="caption" color="textMuted">
        Drop a pin where you’ll meet. It has to be on campus, so pick a busy, well-lit public place.
        You and the buyer both check in there.
      </Text>
      {spots.length ? (
        <>
          <Text variant="caption" color="textMuted">
            Suggested spots (optional)
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {spots.map((s) => (
              <Chip
                key={s.id}
                role="radio"
                label={s.name}
                selected={spotId === s.id}
                onPress={() => pickSpot(s)}
              />
            ))}
          </View>
        </>
      ) : null}
      <PinPicker
        campus={campus}
        pin={pin}
        focus={focus}
        spots={spots.map((s) => ({
          id: s.id,
          name: s.name,
          latitude: s.latitude,
          longitude: s.longitude,
        }))}
        onPin={(p, name) => {
          setPin(p);
          setSpotId(null);
          setError(null);
          if (name && !place.trim()) setPlace(name.slice(0, 80));
        }}
      />
      {!spotId ? (
        <>
          <Input
            label="Place name"
            value={place}
            onChangeText={setPlace}
            maxLength={80}
            placeholder="Library front steps"
          />
          <Text variant="label">Check-in radius</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {PIN_RADII.map((r) => (
              <Chip
                key={r}
                role="radio"
                label={`${r} m`}
                selected={radiusM === r}
                onPress={() => setRadiusM(r)}
              />
            ))}
          </View>
        </>
      ) : null}
      <DateTimeField
        label="Meetup time"
        value={at}
        defaultValue={defaultMeetup()}
        onChange={setAt}
        timeZone={timeZone}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label="Accept and plan"
          size="md"
          fullWidth={false}
          loading={busy}
          onPress={confirm}
        />
        <Button label="Back" variant="ghost" size="md" fullWidth={false} onPress={onCancel} />
      </View>
    </View>
  );
}
