import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, {
  Circle,
  Marker,
  type MapPressEvent,
  type MarkerDragStartEndEvent,
} from 'react-native-maps';

import { Button, Notice, Text } from '@/components/ui';
import { currentFix, formatDistance, requestLocationAccess } from '@/features/attendance';
import { distanceMeters } from '@/features/attendance/geo';
import { palette, useTheme, useResponsive } from '@/theme';

import { DEFAULT_CAMPUS_POINT, nativeMapProvider, regionForPoint, type MapPoint } from './helpers';

export interface LocationPinPickerProps {
  value: MapPoint | null;
  onChange: (point: MapPoint | null, meta?: { accuracy?: number | null }) => void;
  /** Campus center for "Center on campus" and initial fallback viewport. */
  campus?: MapPoint | null;
  /** Optional campus boundary radius (metres) — draws boundary ring and warns if outside. */
  boundaryM?: number | null;
  /** Optional check-in / meetup radius preview circle (metres). */
  radiusM?: number | null;
  /** Allow clearing an already-dropped pin. */
  allowClear?: boolean;
  /** Short helper prompt shown under the map. */
  hint?: string;
  height?: number;
  testID?: string;
}

/**
 * Interactive native map pin picker (Apple Maps on iOS, Google Maps on Android).
 * Tap anywhere on the map or drag the pin — no raw latitude/longitude typing required.
 */
export function LocationPinPicker({
  value,
  onChange,
  campus,
  boundaryM,
  radiusM,
  allowClear = false,
  hint = 'Tap anywhere on the map or drag the pin to set the exact spot.',
  height,
  testID,
}: LocationPinPickerProps) {
  const { mapHeight } = useResponsive();
  const resolvedHeight = height ?? mapHeight(240);
  const { colors, radius, scheme, spacing } = useTheme();
  const mapRef = useRef<MapView | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const fallbackCenter = campus ?? DEFAULT_CAMPUS_POINT;
  const initialRegion = regionForPoint(value ?? fallbackCenter, radiusM ?? (value ? null : 400));

  const valueLat = value?.latitude;
  const valueLng = value?.longitude;

  useEffect(() => {
    if (valueLat != null && valueLng != null && mapRef.current) {
      mapRef.current.animateToRegion(
        regionForPoint({ latitude: valueLat, longitude: valueLng }, radiusM),
        250,
      );
    }
  }, [valueLat, valueLng, radiusM]);

  const distanceFromCampus = value && campus ? distanceMeters(campus, value) : null;
  const outsideBoundary =
    distanceFromCampus !== null && boundaryM != null && distanceFromCampus > boundaryM;

  function handleMapPress(e: MapPressEvent) {
    const coord = e.nativeEvent?.coordinate;
    if (!coord) return;
    setLocationError(null);
    onChange({ latitude: coord.latitude, longitude: coord.longitude }, { accuracy: null });
  }

  function handleDragEnd(e: MarkerDragStartEndEvent) {
    const coord = e.nativeEvent?.coordinate;
    if (!coord) return;
    setLocationError(null);
    onChange({ latitude: coord.latitude, longitude: coord.longitude }, { accuracy: null });
  }

  async function locateCurrentSpot() {
    setLocating(true);
    setLocationError(null);
    try {
      const access = await requestLocationAccess();
      if (access !== 'granted') {
        setLocationError('Allow location access for Get Active to use your current spot.');
        return;
      }
      const fix = await currentFix();
      if (fix.mocked) {
        setLocationError(
          'Your phone is reporting a simulated location. Turn it off and try again.',
        );
        return;
      }
      const next = { latitude: fix.latitude, longitude: fix.longitude };
      onChange(next, { accuracy: fix.accuracy });
      mapRef.current?.animateToRegion(regionForPoint(next, radiusM), 300);
    } catch {
      setLocationError('We couldn’t read your location. Make sure Location is on and try again.');
    } finally {
      setLocating(false);
    }
  }

  function centerOnCampus() {
    setLocationError(null);
    mapRef.current?.animateToRegion(regionForPoint(fallbackCenter, radiusM ?? 400), 300);
  }

  return (
    <View testID={testID ?? 'location-pin-picker'} style={{ gap: spacing.sm }}>
      <View
        style={{
          height: resolvedHeight,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: outsideBoundary ? colors.danger : colors.border,
          overflow: 'hidden',
          backgroundColor: colors.card,
        }}
      >
        <MapView
          ref={mapRef}
          testID="location-pin-picker-map"
          provider={nativeMapProvider()}
          style={StyleSheet.absoluteFill}
          initialRegion={initialRegion}
          userInterfaceStyle={scheme}
          onPress={handleMapPress}
          pitchEnabled={false}
          rotateEnabled={false}
          toolbarEnabled={false}
        >
          {campus && boundaryM ? (
            <Circle
              testID="location-pin-picker-boundary"
              center={campus}
              radius={boundaryM}
              strokeColor={colors.border}
              fillColor="rgba(128, 128, 136, 0.08)"
              strokeWidth={1.5}
            />
          ) : null}
          {value && radiusM && radiusM > 0 ? (
            <Circle
              testID="location-pin-picker-radius"
              center={value}
              radius={radiusM}
              strokeColor={palette.red[550]}
              fillColor="rgba(201, 54, 48, 0.16)"
              strokeWidth={2}
            />
          ) : null}
          {value ? (
            <Marker
              testID="location-pin-picker-marker"
              coordinate={value}
              draggable
              onDragEnd={handleDragEnd}
              pinColor={palette.red[550]}
            />
          ) : null}
        </MapView>
      </View>

      <Text variant="caption" color="textMuted">
        {value ? `Pin dropped on map. ${hint}` : hint}
      </Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Button
          label="Use my current location"
          variant="outline"
          size="md"
          fullWidth={false}
          loading={locating}
          onPress={() => void locateCurrentSpot()}
        />
        {campus ? (
          <Button
            label="Center on campus"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={centerOnCampus}
          />
        ) : null}
        {allowClear && value ? (
          <Button
            label="Clear pin"
            variant="ghost"
            size="md"
            fullWidth={false}
            onPress={() => onChange(null)}
          />
        ) : null}
      </View>

      {outsideBoundary && distanceFromCampus !== null && boundaryM != null ? (
        <Notice
          tone="error"
          message={`That pin is ${formatDistance(distanceFromCampus)} from the campus centre, outside the ${formatDistance(boundaryM)} campus boundary.`}
        />
      ) : null}
      {locationError ? <Notice tone="error" message={locationError} /> : null}
    </View>
  );
}
