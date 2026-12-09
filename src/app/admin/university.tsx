import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { NavRow } from '@/components/admin/parts';
import {
  Button,
  Card,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { PinMap } from '@/components/yard/pin-map';
import {
  getUniversitySettings,
  updateOrganizationLimits,
  updateUniversity,
  type UniversitySettings,
} from '@/features/admin';
import { authErrorMessage } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { parseCoordinates, type LatLng } from '@/features/yard';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Spec §15 "Manage campus settings", §42 "University settings". Saves are checked by RLS + triggers. */
export default function UniversitySettingsScreen() {
  const profile = useMyProfile();
  const universityId = profile.status === 'ready' ? profile.profile.university_id : null;
  const data = useQuery(
    universityId ? `university-settings:${universityId}` : null,
    () => getUniversitySettings(universityId ?? ''),
    'We couldn’t load your university settings.',
  );
  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  return (
    <SettingsForm
      key={data.data.university.updated_at}
      settings={data.data}
      onSaved={data.reload}
    />
  );
}

function SettingsForm({
  settings,
  onSaved,
}: {
  settings: UniversitySettings;
  onSaved: () => void;
}) {
  const { spacing } = useTheme();
  const permissions = usePermissions();
  const u = settings.university;
  const canEdit = permissions.permissions.has('university.manage_settings');
  // Only University Admins hold roles.manage; the limits RLS checks is_university_admin.
  const isAdmin = permissions.permissions.has('roles.manage');
  const [name, setName] = useState(u.name);
  const [shortName, setShortName] = useState(u.short_name ?? '');
  const [city, setCity] = useState(u.city ?? '');
  const [state, setState] = useState(u.state ?? '');
  const [timezone, setTimezone] = useState(u.timezone);
  const [centre, setCentre] = useState<LatLng | null>(
    u.latitude != null && u.longitude != null
      ? { latitude: u.latitude, longitude: u.longitude }
      : null,
  );
  const [coordText, setCoordText] = useState(
    centre ? `${centre.latitude}, ${centre.longitude}` : '',
  );
  const [boundary, setBoundary] = useState(String(u.yard_boundary_m));
  const [maxOrgs, setMaxOrgs] = useState(
    String(settings.limits?.max_organizations_per_active_member ?? ''),
  );
  const [maxOfficers, setMaxOfficers] = useState(
    String(settings.limits?.max_officers_per_organization ?? ''),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const boundaryM = Number(boundary);
  const boundaryOk = Number.isInteger(boundaryM) && boundaryM >= 100 && boundaryM <= 50_000;
  const tzOk = isValidTimeZone(timezone.trim());

  async function saveCampus() {
    setError(null);
    setSaved(null);
    if (!name.trim()) return setError('Enter the university’s name.');
    if (!tzOk) return setError('Enter a time zone like America/New_York.');
    if (!boundaryOk)
      return setError('The Yard boundary must be a whole number from 100 to 50,000 metres.');
    setBusy(true);
    try {
      await updateUniversity(u.id, {
        name: name.trim(),
        short_name: shortName.trim() || null,
        city: city.trim() || null,
        state: state.trim() || null,
        timezone: timezone.trim(),
        latitude: centre?.latitude ?? null,
        longitude: centre?.longitude ?? null,
        yard_boundary_m: boundaryM,
      });
      setSaved('Campus settings saved.');
      onSaved();
    } catch (e) {
      logger.warn('Saving university settings failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveLimits() {
    setError(null);
    setSaved(null);
    const orgs = Number(maxOrgs);
    const officers = Number(maxOfficers);
    if (!Number.isInteger(orgs) || orgs < 1 || orgs > 20)
      return setError('Organizations per Active Member must be from 1 to 20.');
    if (!Number.isInteger(officers) || officers < 1 || officers > 50)
      return setError('Officers per organization must be from 1 to 50.');
    setBusy(true);
    try {
      await updateOrganizationLimits(u.id, orgs, officers);
      setSaved('Organization limits saved.');
      onSaved();
    } catch (e) {
      logger.warn('Saving organization limits failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      {!canEdit ? (
        <Notice tone="info" message="Only University Admins can change these settings." />
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      {saved ? <Notice tone="success" message={saved} /> : null}
      <Card>
        <View style={{ gap: spacing.md }}>
          <Text variant="subheading">Campus</Text>
          <Input label="University name" value={name} onChangeText={setName} editable={canEdit} />
          <Input
            label="Short name"
            value={shortName}
            onChangeText={setShortName}
            editable={canEdit}
          />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 2 }}>
              <Input label="City" value={city} onChangeText={setCity} editable={canEdit} />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                label="State"
                value={state}
                onChangeText={setState}
                editable={canEdit}
                autoCapitalize="characters"
              />
            </View>
          </View>
          <Input
            label="Time zone"
            hint="Event times and “today” use this zone, e.g. America/New_York."
            value={timezone}
            onChangeText={setTimezone}
            autoCapitalize="none"
            autoCorrect={false}
            editable={canEdit}
            error={timezone && !tzOk ? 'Not a recognised time zone.' : undefined}
          />
        </View>
      </Card>
      <Card>
        <View style={{ gap: spacing.md }}>
          <Text variant="subheading">Campus centre and The Yard boundary</Text>
          <Text variant="caption" color="textMuted">
            Yard meet-up spots must be within this distance of the campus centre. Tap the map or
            paste coordinates.
          </Text>
          {centre ? (
            <PinMap
              campus={centre}
              boundaryM={boundaryOk ? boundaryM : u.yard_boundary_m}
              pin={centre}
              onPick={(p) => {
                if (!canEdit) return;
                setCentre(p);
                setCoordText(`${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`);
              }}
            />
          ) : null}
          <Input
            label="Centre coordinates (latitude, longitude)"
            value={coordText}
            onChangeText={(t) => {
              setCoordText(t);
              const p = parseCoordinates(t);
              if (p) setCentre(p);
            }}
            keyboardType="numbers-and-punctuation"
            editable={canEdit}
            error={
              coordText && !parseCoordinates(coordText) ? 'Use “latitude, longitude”.' : undefined
            }
          />
          <Input
            label="Yard boundary (metres)"
            value={boundary}
            onChangeText={setBoundary}
            keyboardType="number-pad"
            editable={canEdit}
            error={boundary && !boundaryOk ? '100 to 50,000 metres.' : undefined}
          />
        </View>
      </Card>
      {canEdit ? (
        <Button label="Save campus settings" loading={busy} onPress={() => void saveCampus()} />
      ) : null}

      {settings.limits ? (
        <Card>
          <View style={{ gap: spacing.md }}>
            <Text variant="subheading">Organization limits</Text>
            <Input
              label="Organizations each Active Member can lead"
              value={maxOrgs}
              onChangeText={setMaxOrgs}
              keyboardType="number-pad"
              editable={isAdmin}
            />
            <Input
              label="Officers per organization"
              value={maxOfficers}
              onChangeText={setMaxOfficers}
              keyboardType="number-pad"
              editable={isAdmin}
            />
            {isAdmin ? (
              <Button
                label="Save limits"
                variant="outline"
                loading={busy}
                onPress={() => void saveLimits()}
              />
            ) : null}
          </View>
        </Card>
      ) : null}

      <NavRow
        icon="mail-outline"
        label="Email rules"
        hint="Which school emails can sign up"
        onPress={() => router.push('/admin/email-rules')}
      />
      <NavRow
        icon="map-outline"
        label="Next Door schools"
        hint="Nearby universities your students can see"
        onPress={() => router.push('/next-door/manage/school')}
      />
    </Screen>
  );
}
