import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { Badge, Button, Card, Text } from '@/components/ui';
import { palette, useResponsive, useTheme } from '@/theme';

import { DEFAULT_CAMPUS_POINT, regionForPoints, type MapPoint } from './helpers';
import { NativeMap } from './native-map';
import type { NativeMapMarker, NativeMapRef } from './native-map.types';

export interface CampusMapItem {
  id: string;
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  badge?: string | null;
  latitude: number;
  longitude: number;
  actionLabel: string;
  onAction: () => void;
}

export interface CampusMapViewProps {
  items: readonly CampusMapItem[];
  homeCampus?: (MapPoint & { name?: string }) | null;
  emptyMessage?: string;
  height?: number;
  testID?: string;
}

/**
 * Multi-marker interactive native map (Apple Maps on iOS, MapLibre + OpenFreeMap on Android)
 * for browsing participating schools (Next Door) or campus events. Tapping any pin selects it
 * and shows an action card below the map.
 */
export function CampusMapView({
  items,
  homeCampus,
  emptyMessage = 'No map pins available yet.',
  height,
  testID,
}: CampusMapViewProps) {
  const { mapHeight } = useResponsive();
  const resolvedHeight = height ?? mapHeight(320);
  const { colors, radius, scheme, spacing } = useTheme();
  const mapRef = useRef<NativeMapRef | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(items[0]?.id ?? null);

  const points = useMemo(() => {
    const pts: MapPoint[] = items.map((i) => ({ latitude: i.latitude, longitude: i.longitude }));
    if (homeCampus) pts.push({ latitude: homeCampus.latitude, longitude: homeCampus.longitude });
    return pts;
  }, [items, homeCampus]);

  const initialRegion = useMemo(
    () => regionForPoints(points, homeCampus ?? DEFAULT_CAMPUS_POINT),
    [points, homeCampus],
  );

  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null;

  const markers = useMemo<NativeMapMarker[]>(() => {
    const list: NativeMapMarker[] = [];
    if (homeCampus) {
      list.push({
        id: 'home-campus',
        testID: 'campus-map-home-marker',
        coordinate: { latitude: homeCampus.latitude, longitude: homeCampus.longitude },
        title: homeCampus.name ?? 'Your campus',
        description: 'Your campus',
        color: palette.neutral[950],
      });
    }
    for (const item of items) {
      const isSelected = item.id === selected?.id;
      list.push({
        id: item.id,
        testID: `campus-map-marker-${item.id}`,
        coordinate: { latitude: item.latitude, longitude: item.longitude },
        title: item.title,
        description: item.subtitle ?? undefined,
        color: isSelected ? palette.red[700] : palette.red[550],
        selected: isSelected,
        onPress: () => setSelectedId(item.id),
      });
    }
    return list;
  }, [homeCampus, items, selected?.id]);

  return (
    <View testID={testID ?? 'campus-map-view'} style={{ gap: spacing.sm }}>
      <View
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
          testID="campus-map-view-map"
          initialRegion={initialRegion}
          scheme={scheme}
          markers={markers}
        />
      </View>

      {selected ? (
        <Card testID="campus-map-selected-card">
          <View style={{ gap: spacing.xs }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.sm,
              }}
            >
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flex: 1 }}
              >
                <Ionicons name="location" size={18} color={colors.brand} />
                <Text variant="bodyStrong" numberOfLines={2} style={{ flex: 1 }}>
                  {selected.title}
                </Text>
              </View>
              {selected.badge ? <Badge label={selected.badge} tone="brand" /> : null}
            </View>
            {selected.subtitle ? (
              <Text variant="caption" color="textMuted" numberOfLines={2}>
                {selected.subtitle}
              </Text>
            ) : null}
            {selected.meta ? (
              <Text variant="caption" color="textSecondary">
                {selected.meta}
              </Text>
            ) : null}
            <View style={{ paddingTop: spacing.xxs }}>
              <Button label={selected.actionLabel} size="md" onPress={selected.onAction} />
            </View>
          </View>
        </Card>
      ) : (
        <Text align="center" color="textMuted">
          {emptyMessage}
        </Text>
      )}
    </View>
  );
}
