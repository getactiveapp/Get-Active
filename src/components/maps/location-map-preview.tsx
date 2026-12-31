import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Text } from '@/components/ui';
import { palette, useResponsive, useTheme } from '@/theme';

import { openInNativeMaps, regionForPoint, type MapPoint } from './helpers';
import { NativeMap } from './native-map';
import type { NativeMapCircle, NativeMapMarker } from './native-map.types';

export interface LocationMapPreviewProps {
  point: MapPoint;
  label?: string | null;
  subtitle?: string | null;
  /** Optional geofence / meetup check-in radius circle in metres. */
  radiusM?: number | null;
  /** Optional campus boundary circle in metres. */
  campus?: MapPoint | null;
  boundaryM?: number | null;
  height?: number;
  showOpenButton?: boolean;
  onOpenError?: (message: string) => void;
  testID?: string;
}

/**
 * Read-only interactive native map (Apple Maps on iOS, MapLibre + OpenFreeMap on Android)
 * showing a pin, optional check-in radius circle, location label, and an "Open in Maps" button.
 */
export function LocationMapPreview({
  point,
  label,
  subtitle,
  radiusM,
  campus,
  boundaryM,
  height,
  showOpenButton = true,
  onOpenError,
  testID,
}: LocationMapPreviewProps) {
  const { mapHeight } = useResponsive();
  const resolvedHeight = height ?? mapHeight(190);
  const { colors, radius, scheme, spacing } = useTheme();
  const region = useMemo(() => regionForPoint(point, radiusM), [point, radiusM]);

  const circles = useMemo<NativeMapCircle[]>(() => {
    const list: NativeMapCircle[] = [];
    if (campus && boundaryM) {
      list.push({
        id: 'boundary',
        testID: 'location-map-boundary-circle',
        center: campus,
        radiusM: boundaryM,
        strokeColor: colors.border,
        fillColor: 'rgba(128, 128, 136, 0.08)',
        strokeWidth: 1.5,
      });
    }
    if (radiusM && radiusM > 0) {
      list.push({
        id: 'radius',
        testID: 'location-map-radius-circle',
        center: point,
        radiusM,
        strokeColor: palette.red[500],
        fillColor: 'rgba(236, 38, 28, 0.16)',
        strokeWidth: 2,
      });
    }
    return list;
  }, [boundaryM, campus, colors.border, point, radiusM]);

  const markers = useMemo<NativeMapMarker[]>(
    () => [
      {
        id: 'preview-pin',
        testID: 'location-map-preview-marker',
        coordinate: point,
        title: label ?? undefined,
        description: subtitle ?? undefined,
        color: palette.red[500],
      },
    ],
    [label, point, subtitle],
  );

  return (
    <View
      testID={testID ?? 'location-map-preview'}
      style={{
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.card,
        overflow: 'hidden',
      }}
    >
      <View style={{ height: resolvedHeight, width: '100%' }}>
        <NativeMap
          testID="location-map-preview-map"
          initialRegion={region}
          region={region}
          scheme={scheme}
          scrollEnabled
          zoomEnabled
          circles={circles}
          markers={markers}
        />
      </View>

      {label || subtitle || showOpenButton ? (
        <View
          style={{
            padding: spacing.sm,
            gap: spacing.xs,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            backgroundColor: colors.surface,
          }}
        >
          {label || subtitle ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
              <Ionicons name="location" size={16} color={colors.brand} />
              <View style={{ flex: 1 }}>
                {label ? (
                  <Text variant="bodyStrong" numberOfLines={2}>
                    {label}
                  </Text>
                ) : null}
                {subtitle ? (
                  <Text variant="caption" color="textMuted" numberOfLines={2}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}
          {showOpenButton ? (
            <Button
              label="Open in Maps"
              variant="outline"
              size="md"
              fullWidth={false}
              onPress={() => {
                void openInNativeMaps(point, label).then((ok) => {
                  if (!ok) {
                    onOpenError?.('We couldn’t open a maps app on this phone.');
                  }
                });
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
