import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { PinMap, type PinMapSpot } from '@/components/yard/pin-map';
import { Button, Input, Notice, Text } from '@/components/ui';
import { currentFix, requestLocationAccess } from '@/features/attendance';
import {
  campusCheck,
  parseCoordinates,
  searchPlaces,
  type LatLng,
  type PlaceResult,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export interface CampusArea extends LatLng {
  name: string;
  boundaryM: number;
}

/**
 * Drop a pin on campus: tap the map, search an address or building, enter coordinates, or (as an
 * optional convenience) use the phone's location. Shows right away when a pin is off campus; the
 * database makes the same check (migration 3900), so nothing off campus is ever saved.
 */
export function PinPicker({
  campus,
  pin,
  spots = [],
  focus: externalFocus,
  onPin,
}: {
  campus: CampusArea | null;
  pin: LatLng | null;
  spots?: readonly PinMapSpot[];
  /** Move the map here (a suggested spot was chosen). */
  focus?: LatLng | null;
  onPin: (point: LatLng, name?: string) => void;
}) {
  const { spacing } = useTheme();
  const [ownFocus, setOwnFocus] = useState<LatLng | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [coords, setCoords] = useState('');
  const [error, setError] = useState<string | null>(null);
  const check = campus && pin ? campusCheck(campus, campus.boundaryM, pin) : null;

  function drop(p: LatLng, name?: string, move = false) {
    setError(null);
    if (move) setOwnFocus({ ...p });
    onPin(p, name);
  }

  async function search() {
    if (!campus) return;
    setSearching(true);
    setError(null);
    try {
      setResults(await searchPlaces(query, campus, campus.boundaryM));
    } catch (e) {
      logger.warn('Yard address search failed', e);
      setError(e instanceof Error ? e.message : 'Address search isn’t available right now.');
    } finally {
      setSearching(false);
    }
  }

  async function locateMe() {
    setLocating(true);
    setError(null);
    try {
      const access = await requestLocationAccess();
      if (access !== 'granted') {
        throw new Error('Allow location access for Get Active, or drop the pin on the map.');
      }
      const fix = await currentFix();
      drop({ latitude: fix.latitude, longitude: fix.longitude }, undefined, true);
    } catch (e) {
      logger.warn('Locating for the meetup pin failed', e);
      setError(e instanceof Error ? e.message : 'We couldn’t get your location.');
    } finally {
      setLocating(false);
    }
  }

  function applyCoordinates() {
    const p = parseCoordinates(coords);
    if (!p) {
      setError('Enter coordinates like 39.7170, -83.8790.');
      return;
    }
    drop(p, undefined, true);
  }

  return (
    <View style={{ gap: spacing.sm }}>
      {campus ? (
        <PinMap
          campus={campus}
          boundaryM={campus.boundaryM}
          pin={pin}
          focus={ownFocus ?? externalFocus ?? null}
          spots={spots}
          onPick={(p) => drop(p)}
        />
      ) : (
        <Notice
          tone="brand"
          message="Your campus location isn’t set yet, so pins can’t be checked. Ask a University Admin."
        />
      )}
      {check ? (
        check.ok ? (
          <Notice
            tone="success"
            message={`On campus: ${check.distanceM} m from the ${campus?.name ?? 'campus'} centre.`}
          />
        ) : (
          <Notice tone="error" message={check.message ?? 'That pin is off campus.'} />
        )
      ) : null}
      <Input
        label="Search an address or building"
        value={query}
        onChangeText={(v) => {
          setQuery(v);
          setResults(null);
        }}
        placeholder="Student Center, Wilberforce OH"
        returnKeyType="search"
        onSubmitEditing={() => void search()}
        autoCorrect={false}
      />
      <Button
        label="Find on map"
        variant="outline"
        size="md"
        fullWidth={false}
        loading={searching}
        disabled={query.trim().length < 3}
        onPress={() => void search()}
      />
      {results ? (
        results.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {results.map((r) => (
              <Chip
                key={`${r.latitude},${r.longitude}`}
                label={r.name}
                selected={false}
                onPress={() => drop(r, r.name, true)}
              />
            ))}
          </View>
        ) : (
          <Text variant="caption" color="textMuted">
            Nothing found. Try the map or enter coordinates.
          </Text>
        )
      ) : null}
      <Input
        label="Or enter coordinates"
        value={coords}
        onChangeText={setCoords}
        placeholder="39.7170, -83.8790"
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={applyCoordinates}
      />
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          label="Use coordinates"
          variant="outline"
          size="md"
          fullWidth={false}
          disabled={!coords.trim()}
          onPress={applyCoordinates}
        />
        <Button
          label="Use my location"
          variant="ghost"
          size="md"
          fullWidth={false}
          loading={locating}
          onPress={() => void locateMe()}
        />
      </View>
      {error ? <Notice tone="error" message={error} /> : null}
    </View>
  );
}
