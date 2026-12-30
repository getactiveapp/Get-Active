import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';

import { Button, Text } from '@/components/ui';
import { palette, useTheme, useResponsive } from '@/theme';

import { nativeMapProvider, openInNativeMaps, regionForPoint, type MapPoint } from './helpers';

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
 * Read-only interactive native map (Apple Maps on iOS, Google Maps on Android) showing a pin,
 * optional check-in radius circle, location label, and an "Open in Maps" button.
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
  const region = regionForPoint(point, radiusM);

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
        <MapView
          testID="location-map-preview-map"
          provider={nativeMapProvider()}
          style={StyleSheet.absoluteFill}
          initialRegion={region}
          region={region}
          userInterfaceStyle={scheme}
          scrollEnabled
          zoomEnabled
          pitchEnabled={false}
          rotateEnabled={false}
          toolbarEnabled={false}
        >
          {campus && boundaryM ? (
            <Circle
              testID="location-map-boundary-circle"
              center={campus}
              radius={boundaryM}
              strokeColor={colors.border}
              fillColor="rgba(128, 128, 136, 0.08)"
              strokeWidth={1.5}
            />
          ) : null}
          {radiusM && radiusM > 0 ? (
            <Circle
              testID="location-map-radius-circle"
              center={point}
              radius={radiusM}
              strokeColor={palette.red[550]}
              fillColor="rgba(201, 54, 48, 0.16)"
              strokeWidth={2}
            />
          ) : null}
          <Marker
            testID="location-map-preview-marker"
            coordinate={point}
            title={label ?? undefined}
            description={subtitle ?? undefined}
            pinColor={palette.red[550]}
          />
        </MapView>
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
