import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { DateTimeField } from '@/components/date-time-field';
import { Button, Notice, Text } from '@/components/ui';
import { YARD } from '@/features/yard';
import { useTheme } from '@/theme';
import type { YardMeetupSpot } from '@/types/database';

function defaultMeetup(now = Date.now()): Date {
  const hour = 3600_000;
  return new Date(Math.ceil((now + hour) / (30 * 60_000)) * 30 * 60_000);
}

/**
 * Seller sets where and when to meet when accepting (spec §21 safe spots; §17 no messaging).
 * A safe spot is required when the campus has any.
 */
export function MeetupPlanner({
  spots,
  defaultSpotId,
  timeZone,
  busy,
  onConfirm,
  onCancel,
}: {
  spots: readonly YardMeetupSpot[];
  defaultSpotId: string | null;
  timeZone: string;
  busy: boolean;
  onConfirm: (plan: { spotId: string | null; at: Date }) => void;
  onCancel: () => void;
}) {
  const { spacing } = useTheme();
  const [spotId, setSpotId] = useState<string | null>(
    spots.some((s) => s.id === defaultSpotId) ? defaultSpotId : (spots[0]?.id ?? null),
  );
  const [at, setAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  function confirm() {
    const when = at ?? defaultMeetup();
    const ms = when.getTime() - Date.now();
    if (ms < YARD.meetupMinMinutes * 60_000 || ms > YARD.meetupMaxDays * 86_400_000) {
      setError(
        `Pick a time from ${YARD.meetupMinMinutes} minutes to ${YARD.meetupMaxDays} days from now.`,
      );
      return;
    }
    if (spots.length && !spotId) {
      setError('Choose a safe meetup spot.');
      return;
    }
    setError(null);
    onConfirm({ spotId, at: when });
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="label">Safe meetup spot</Text>
      {spots.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {spots.map((s) => (
            <Chip
              key={s.id}
              role="radio"
              label={s.name}
              selected={spotId === s.id}
              onPress={() => setSpotId(s.id)}
            />
          ))}
        </View>
      ) : (
        <Text variant="caption" color="textMuted">
          Your campus has no safe meetup spots yet. Agree on a busy, public place on campus.
        </Text>
      )}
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
