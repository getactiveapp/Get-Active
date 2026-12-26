import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { PinMap, type PinMapSpot } from '@/components/yard/pin-map';
import { Button, Input, Notice, Text } from '@/components/ui';
import { currentFix, requestLocationAccess } from '@/features/attendance';
import { campusCheck, searchPlaces, type LatLng, type PlaceResult } from '@/features/yard';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export interface CampusArea extends LatLng {
  name: string;
  boundaryM: number;
}

/**
 * Drop a pin on campus with native Apple Maps (iOS) / Google Maps (Android):
 * tap the map, drag the pin, search a building/address, or use your current location.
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
  const [error, setError] = useState<string | null>(null);

  const check = pin && campus ? campusCheck(campus, campus.boundaryM, pin) : null;

  function drop(p: LatLng, name?: string, focus = false) {
    setError(null);
    if (focus) setOwnFocus(p);
    onPin(p, name);
  }

  async function search() {
    if (!campus || query.trim().length < 3) return;
    setSearching(true);
    setError(null);
    try {
      const hits = await searchPlaces(query, campus, campus.boundaryM);
      setResults(hits);
    } catch (e) {
      logger.warn('Place search failed', e);
      setError('Place search isn’t available right now. Tap the map instead.');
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
        setError('Allow location access for Get Active to use your current spot.');
        return;
      }
      const fix = await currentFix();
      if (fix.mocked) {
        setError('Your phone is reporting a simulated location. Turn it off and try again.');
        return;
      }
      drop({ latitude: fix.latitude, longitude: fix.longitude }, undefined, true);
    } catch (e) {
      logger.warn('Reading location failed', e);
      setError('We couldn’t read your location. Make sure Location is on and try again.');
    } finally {
      setLocating(false);
    }
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <PinMap
        campus={campus}
        boundaryM={campus?.boundaryM ?? 2000}
        pin={pin}
        focus={ownFocus ?? externalFocus}
        spots={spots}
        onPick={(p) => drop(p)}
      />
      <Text variant="caption" color="textMuted">
        Tap the map or drag the pin to drop it where you’ll meet on campus.
      </Text>
      {check && !check.ok && check.message ? <Notice tone="error" message={check.message} /> : null}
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
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          label="Find on map"
          variant="outline"
          size="md"
          fullWidth={false}
          loading={searching}
          disabled={!campus || query.trim().length < 3}
          onPress={() => void search()}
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
            Nothing found. Tap the map to drop your pin.
          </Text>
        )
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
    </View>
  );
}
