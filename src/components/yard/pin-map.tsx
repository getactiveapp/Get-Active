import { useCallback, useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';

import {
  DEFAULT_CAMPUS_POINT,
  NativeMap,
  regionForPoint,
  type NativeMapCircle,
  type NativeMapMarker,
  type NativeMapRef,
} from '@/components/maps';
import type { LatLng } from '@/features/yard/map';
import { palette, useResponsive, useTheme } from '@/theme';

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
 * Interactive native campus map (Apple Maps on iOS, MapLibre + OpenFreeMap on Android) with
 * campus boundary ring, optional preset campus spots, and a draggable meetup pin.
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
  const mapRef = useRef<NativeMapRef | null>(null);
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

  const handlePick = useCallback(
    (point: LatLng) => {
      if (!interactive || !onPick) return;
      onPick({ latitude: point.latitude, longitude: point.longitude });
    },
    [interactive, onPick],
  );

  const circles = useMemo<NativeMapCircle[]>(() => {
    const list: NativeMapCircle[] = [];
    if (campus && boundaryM > 0) {
      list.push({
        id: 'boundary',
        testID: 'yard-pin-map-boundary',
        center: campus,
        radiusM: boundaryM,
        strokeColor: colors.border,
        fillColor: 'rgba(128, 128, 136, 0.08)',
        strokeWidth: 1.5,
      });
    }
    if (pin && pinRadiusM && pinRadiusM > 0) {
      list.push({
        id: 'radius',
        testID: 'yard-pin-map-radius',
        center: pin,
        radiusM: pinRadiusM,
        strokeColor: palette.red[550],
        fillColor: 'rgba(201, 54, 48, 0.16)',
        strokeWidth: 2,
      });
    }
    return list;
  }, [boundaryM, campus, colors.border, pin, pinRadiusM]);

  const markers = useMemo<NativeMapMarker[]>(() => {
    const list: NativeMapMarker[] = spots.map((s) => ({
      id: `spot-${s.id}`,
      coordinate: { latitude: s.latitude, longitude: s.longitude },
      title: s.name,
      color: palette.neutral[950],
      onPress: () => onPick?.({ latitude: s.latitude, longitude: s.longitude }),
    }));
    if (pin) {
      list.push({
        id: 'meetup-pin',
        testID: 'yard-pin-map-marker',
        coordinate: pin,
        color: palette.red[550],
        draggable: interactive && Boolean(onPick),
        onDragEnd: interactive && onPick ? handlePick : undefined,
      });
    }
    return list;
  }, [handlePick, interactive, onPick, pin, spots]);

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
      <NativeMap
        ref={mapRef}
        testID="yard-pin-map-view"
        initialRegion={initialRegion}
        scheme={scheme}
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        onPress={interactive && onPick ? handlePick : undefined}
        circles={circles}
        markers={markers}
      />
    </View>
  );
}
