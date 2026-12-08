import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Chip } from '@/components/chip';
import { Button, ErrorState, Input, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { useCampus } from '@/features/events';
import {
  deleteNearby,
  getManagedNearby,
  listOtherGetActiveUniversities,
  type NearbyFormErrors,
  type NearbyUniversityRow,
  nearbyFormFrom,
  saveNearby,
  validateNearbyForm,
} from '@/features/next-door';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load(id: string | null, universityId: string) {
  const [row, others] = await Promise.all([
    id ? getManagedNearby(id) : Promise.resolve(null),
    listOtherGetActiveUniversities(universityId),
  ]);
  return { row, others };
}

export default function NearbySchoolScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const campus = useCampus();
  const universityId = campus.profile?.university_id ?? null;
  const data = useQuery(
    universityId ? `nearby-form:${id ?? 'new'}` : null,
    () => load(id ?? null, universityId ?? ''),
    'We couldn’t load this school.',
  );
  if (campus.loading || data.status === 'idle' || data.status === 'loading')
    return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  return (
    <SchoolForm row={data.data.row} others={data.data.others} universityId={universityId ?? ''} />
  );
}

function SchoolForm({
  row,
  others,
  universityId,
}: {
  row: NearbyUniversityRow | null;
  others: { id: string; name: string }[];
  universityId: string;
}) {
  const { spacing } = useTheme();
  const [form, setForm] = useState(nearbyFormFrom(row));
  const [linked, setLinked] = useState<string | null>(row?.linked_university_id ?? null);
  const [errors, setErrors] = useState<NearbyFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    const e = validateNearbyForm(form);
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    setError(null);
    try {
      await saveNearby(form, linked, row ? { id: row.id } : { universityId });
      router.back();
    } catch (err) {
      logger.warn('Saving nearby school failed', err);
      setError(authErrorMessage(err));
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!row) return;
    Alert.alert(`Remove ${row.name}?`, 'Its event listings are removed from Next Door too.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void deleteNearby(row.id)
            .then(() => router.back())
            .catch((err: unknown) => {
              logger.warn('Removing nearby school failed', err);
              setError(authErrorMessage(err));
            }),
      },
    ]);
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Input
        label="School name"
        value={form.name}
        onChangeText={set('name')}
        maxLength={120}
        error={errors.name}
      />
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 2 }}>
          <Input label="City" value={form.city} onChangeText={set('city')} maxLength={80} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="State" value={form.state} onChangeText={set('state')} maxLength={40} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <Input
            label="Latitude"
            value={form.latitude}
            onChangeText={set('latitude')}
            keyboardType="numbers-and-punctuation"
            placeholder="39.7075"
            error={errors.latitude}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Input
            label="Longitude"
            value={form.longitude}
            onChangeText={set('longitude')}
            keyboardType="numbers-and-punctuation"
            placeholder="-83.8806"
            error={errors.longitude}
          />
        </View>
      </View>
      <Text variant="caption" color="textMuted">
        The campus’s map coordinates. Distance in Next Door is measured from your campus to here.
      </Text>
      <Input
        label="Website (optional)"
        value={form.websiteUrl}
        onChangeText={set('websiteUrl')}
        placeholder="https://"
        autoCapitalize="none"
        keyboardType="url"
        error={errors.websiteUrl}
      />
      {others.length ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">On Get Active?</Text>
          <Text variant="caption" color="textMuted">
            Link the school to show public events it chooses to share with nearby campuses.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Chip
              role="radio"
              label="Not on Get Active"
              selected={linked === null}
              onPress={() => setLinked(null)}
            />
            {others.map((u) => (
              <Chip
                key={u.id}
                role="radio"
                label={u.name}
                selected={linked === u.id}
                onPress={() => setLinked(u.id)}
              />
            ))}
          </View>
        </View>
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label={row ? 'Save changes' : 'Add school'}
        loading={saving}
        onPress={() => void save()}
      />
      {row ? <Button label="Remove school" variant="ghost" onPress={confirmDelete} /> : null}
    </Screen>
  );
}
