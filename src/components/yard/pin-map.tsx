import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, {
  Circle,
  Marker,
  type MapPressEvent,
  type MarkerDragStartEndEvent,
} from 'react-native-maps';

import { DEFAULT_CAMPUS_POINT, nativeMapProvider, regionForPoint } from '@/components/maps';
import type { LatLng } from '@/features/yard/map';
import { palette, useTheme, useResponsive } from '@/theme';

export interface PinMapSpot extends LatLng {
  id: string;
  name: string;
}

export interface PinMapProps {
  campus: LatLng | null;
  boundaryM: number;
  pin: LatLng | null;
  pinRadiusM?: number;
  focus?: LatLng | null;
  spots?: readonly PinMapSpot[];
  /** Called when the user taps the map or drags the pin. Omit for read-only. */
  onPick?: (p: LatLng) => void;
  height?: number;
  interactive?: boolean;
}

/**
 * Interactive native campus map (Apple Maps on iOS, Google Maps on Android) with campus boundary
 * ring, optional preset campus spots, and a draggable meetup pin.
 */
export function PinMap({
  campus,
  boundaryM,
  pin,
  pinRadiusM,
  focus: externalFocus,
  spots = [],
  onPick,
  height,
  interactive = true,
}: PinMapProps) {
  const { mapHeight } = useResponsive();
  const resolvedHeight = height ?? mapHeight(240);
  const { colors, radius, scheme } = useTheme();
  const mapRef = useRef<MapView | null>(null);
  const focus = externalFocus ?? pin ?? campus ?? DEFAULT_CAMPUS_POINT;
  const initialRegion = regionForPoint(focus, pinRadiusM ?? Math.min(boundaryM, 600));

  const targetLat = externalFocus?.latitude ?? pin?.latitude;
  const targetLng = externalFocus?.longitude ?? pin?.longitude;

  useEffect(() => {
    if (targetLat != null && targetLng != null && mapRef.current) {
      mapRef.current.animateToRegion(
        regionForPoint({ latitude: targetLat, longitude: targetLng }, pinRadiusM ?? 200),
        250,
      );
    }
  }, [targetLat, targetLng, pinRadiusM]);

  function handlePress(e: MapPressEvent) {
    if (!interactive || !onPick) return;
    const c = e.nativeEvent?.coordinate;
    if (c) onPick({ latitude: c.latitude, longitude: c.longitude });
  }

  function handleDragEnd(e: MarkerDragStartEndEvent) {
    if (!interactive || !onPick) return;
    const c = e.nativeEvent?.coordinate;
    if (c) onPick({ latitude: c.latitude, longitude: c.longitude });
  }

  return (
    <View
      testID="yard-pin-map"
      style={{
        height: resolvedHeight,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        overflow: 'hidden',
        backgroundColor: colors.card,
      }}
    >
      <MapView
        ref={mapRef}
        testID="yard-pin-map-view"
        provider={nativeMapProvider()}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        userInterfaceStyle={scheme}
        onPress={handlePress}
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        pitchEnabled={false}
        rotateEnabled={false}
        toolbarEnabled={false}
      >
        {campus && boundaryM > 0 ? (
          <Circle
            testID="yard-pin-map-boundary"
            center={campus}
            radius={boundaryM}
            strokeColor={colors.border}
            fillColor="rgba(128, 128, 136, 0.08)"
            strokeWidth={1.5}
          />
        ) : null}
        {spots.map((s) => (
          <Marker
            key={s.id}
            coordinate={{ latitude: s.latitude, longitude: s.longitude }}
            title={s.name}
            pinColor={palette.neutral[950]}
            onPress={() => onPick?.({ latitude: s.latitude, longitude: s.longitude })}
          />
        ))}
        {pin && pinRadiusM && pinRadiusM > 0 ? (
          <Circle
            testID="yard-pin-map-radius"
            center={pin}
            radius={pinRadiusM}
            strokeColor={palette.red[550]}
            fillColor="rgba(201, 54, 48, 0.16)"
            strokeWidth={2}
          />
        ) : null}
        {pin ? (
          <Marker
            testID="yard-pin-map-marker"
            coordinate={pin}
            draggable={interactive && Boolean(onPick)}
            onDragEnd={handleDragEnd}
            pinColor={palette.red[550]}
          />
        ) : null}
      </MapView>
    </View>
  );
}
