import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { DateTimeField } from '@/components/date-time-field';
import { Button, ErrorState, Input, LoadingState, Notice, Screen } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { useCampus } from '@/features/events';
import {
  EXTERNAL_DESCRIPTION_MAX,
  type ExternalEventRow,
  type ExternalFormErrors,
  externalFormFrom,
  getExternalEvent,
  saveExternalEvent,
  validateExternalForm,
} from '@/features/next-door';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';

export default function ExternalListingScreen() {
  const { nearbyId, id } = useLocalSearchParams<{ nearbyId: string; id?: string }>();
  const campus = useCampus();
  const data = useQuery(
    `external-listing:${id ?? 'new'}`,
    () => (id ? getExternalEvent(id) : Promise.resolve(null)),
    'We couldn’t load this listing.',
  );
  if (campus.loading || data.status === 'idle' || data.status === 'loading')
    return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  return (
    <ListingForm
      row={data.data}
      nearbyId={nearbyId ?? ''}
      universityId={campus.profile?.university_id ?? ''}
      timeZone={campus.timeZone}
    />
  );
}

function defaultStart(): Date {
  const d = new Date(Date.now() + 86400000);
  d.setMinutes(0, 0, 0);
  return d;
}

function ListingForm({
  row,
  nearbyId,
  universityId,
  timeZone,
}: {
  row: ExternalEventRow | null;
  nearbyId: string;
  universityId: string;
  timeZone: string;
}) {
  const [form, setForm] = useState(externalFormFrom(row));
  const [startsAt, setStartsAt] = useState<Date | null>(row ? new Date(row.starts_at) : null);
  const [endsAt, setEndsAt] = useState<Date | null>(row ? new Date(row.ends_at) : null);
  const [errors, setErrors] = useState<ExternalFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const start = startsAt ?? defaultStart();
  const end = endsAt ?? new Date(start.getTime() + 2 * 3600000);

  async function save() {
    const e = validateExternalForm(form, start, end);
    // Editing an existing listing keeps its original start even if that's now past.
    if (row && e.when && new Date(row.starts_at).getTime() === start.getTime() && end > start)
      delete e.when;
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    setError(null);
    try {
      await saveExternalEvent(
        form,
        { startsAt: start, endsAt: end },
        row ? { id: row.id } : { universityId, nearbyId },
      );
      router.back();
    } catch (err) {
      logger.warn('Saving external listing failed', err);
      setError(authErrorMessage(err));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Input
        label="Title"
        value={form.title}
        onChangeText={set('title')}
        maxLength={120}
        error={errors.title}
      />
      <Input
        label="Hosted by (optional)"
        value={form.hostName}
        onChangeText={set('hostName')}
        maxLength={120}
        placeholder="Student Activities Board"
      />
      <Input
        label="Description (optional)"
        value={form.description}
        onChangeText={set('description')}
        multiline
        maxLength={EXTERNAL_DESCRIPTION_MAX}
        style={{ minHeight: 110, textAlignVertical: 'top' }}
        error={errors.description}
      />
      <DateTimeField
        label="Starts"
        value={startsAt}
        defaultValue={start}
        timeZone={timeZone}
        onChange={(d) => {
          const length = end.getTime() - start.getTime();
          setStartsAt(d);
          setEndsAt(new Date(d.getTime() + Math.max(length, 3600000)));
        }}
      />
      <DateTimeField
        label="Ends"
        value={endsAt}
        defaultValue={end}
        timeZone={timeZone}
        onChange={setEndsAt}
        error={errors.when}
      />
      <Input
        label="Place"
        value={form.locationName}
        onChangeText={set('locationName')}
        maxLength={120}
        error={errors.locationName}
        placeholder="Student Center Ballroom"
      />
      <Input
        label="Address (optional)"
        value={form.locationAddress}
        onChangeText={set('locationAddress')}
        maxLength={200}
      />
      <Input
        label="Tags (optional)"
        value={form.tags}
        onChangeText={set('tags')}
        placeholder="Music, Free food"
        hint="Up to 5, separated by commas."
        error={errors.tags}
      />
      <Input
        label="Link to the event page"
        value={form.sourceUrl}
        onChangeText={set('sourceUrl')}
        placeholder="https://"
        autoCapitalize="none"
        keyboardType="url"
        error={errors.sourceUrl}
        hint="Required, so students can check the details at the source."
      />
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label={row ? 'Save changes' : 'Add listing'}
        loading={saving}
        onPress={() => void save()}
      />
    </Screen>
  );
}
