import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { PanResponder, Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  fitZoom,
  metersPerPixel,
  project,
  unproject,
  visibleTiles,
  type LatLng,
  type MapView,
} from '@/features/yard/map';
import { useTheme } from '@/theme';

export interface PinMapSpot extends LatLng {
  id: string;
  name: string;
}

const MAP_HEIGHT = 240;
/** OpenStreetMap's tile policy blocks anonymous library user agents, so identify the app. */
const TILE_HEADERS = { 'User-Agent': 'GetActive/1.0 (campus app; yard meetup map)' };
const TAP_SLOP = 8;

/**
 * A small map for dropping a meetup pin. Drag to move, tap to drop the pin, +/- to zoom. The red
 * ring is the campus boundary: pins must be inside it (the database enforces it too). Suggested
 * spots from the University Admins show as small dots.
 */
export function PinMap({
  campus,
  boundaryM,
  pin,
  spots = [],
  focus,
  onPick,
  height = MAP_HEIGHT,
}: {
  campus: LatLng;
  boundaryM: number;
  pin: LatLng | null;
  spots?: readonly PinMapSpot[];
  /** Move the map here (set when the member searches or picks a suggestion). */
  focus?: LatLng | null;
  onPick: (point: LatLng) => void;
  height?: number;
}) {
  const { colors, radius, spacing } = useTheme();
  const [width, setWidth] = useState(0);
  const [centre, setCentre] = useState<LatLng>(campus);
  const [zoom, setZoom] = useState(() => fitZoom(boundaryM, campus.latitude, height));
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [lastFocus, setLastFocus] = useState<LatLng | null>(null);
  if (focus && focus !== lastFocus) {
    setLastFocus(focus);
    setCentre(focus);
    setDrag({ x: 0, y: 0 });
  }

  const view: MapView = useMemo(() => {
    const base: MapView = { centre, zoom, width, height };
    if (!drag.x && !drag.y) return base;
    return { ...base, centre: unproject(base, width / 2 - drag.x, height / 2 - drag.y) };
  }, [centre, zoom, width, height, drag]);

  // The gesture handlers are created once; they read the latest map state from this holder.
  const [live] = useState(() => ({ view, centre, zoom, width, height, onPick }));
  useEffect(() => {
    Object.assign(live, { view, centre, zoom, width, height, onPick });
  });

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderMove: (_e, g) => setDrag({ x: g.dx, y: g.dy }),
        onPanResponderRelease: (e, g) => {
          const s = live;
          if (Math.abs(g.dx) + Math.abs(g.dy) < TAP_SLOP) {
            setDrag({ x: 0, y: 0 });
            s.onPick(
              unproject(
                { centre: s.centre, zoom: s.zoom, width: s.width, height: s.height },
                e.nativeEvent.locationX,
                e.nativeEvent.locationY,
              ),
            );
            return;
          }
          setCentre(s.view.centre);
          setDrag({ x: 0, y: 0 });
        },
        onPanResponderTerminate: () => setDrag({ x: 0, y: 0 }),
      }),
    [live],
  );

  const tiles = width ? visibleTiles(view) : [];
  const campusPx = project(view, campus);
  const ringPx = (2 * boundaryM) / metersPerPixel(campus.latitude, zoom);
  const pinPx = pin ? project(view, pin) : null;

  function zoomBy(delta: number) {
    setCentre(view.centre);
    setDrag({ x: 0, y: 0 });
    setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z + delta)));
  }

  return (
    <View style={{ gap: spacing.xs }}>
      <View
        accessible
        accessibilityLabel="Meetup map. Tap to drop the pin, or use the address and coordinate fields below."
        onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
        style={{
          height,
          overflow: 'hidden',
          borderRadius: radius.md,
          backgroundColor: colors.surfaceAlt,
          borderWidth: 1,
          borderColor: colors.border,
        }}
        {...responder.panHandlers}
      >
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
        >
          {tiles.map((t) => (
            <Image
              key={t.key}
              source={{ uri: t.url, headers: TILE_HEADERS }}
              cachePolicy="memory-disk"
              style={{ position: 'absolute', left: t.left, top: t.top, width: 256, height: 256 }}
            />
          ))}
          {width ? (
            <View
              style={{
                position: 'absolute',
                left: campusPx.x - ringPx / 2,
                top: campusPx.y - ringPx / 2,
                width: ringPx,
                height: ringPx,
                borderRadius: ringPx / 2,
                borderWidth: 3,
                borderColor: colors.brand,
                backgroundColor: 'rgba(236,38,28,0.07)',
              }}
            />
          ) : null}
          {width
            ? spots.map((s) => {
                const p = project(view, s);
                return (
                  <View
                    key={s.id}
                    style={{
                      position: 'absolute',
                      left: p.x - 7,
                      top: p.y - 7,
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      backgroundColor: '#FFFFFF',
                      borderWidth: 3,
                      borderColor: '#0A0A0A',
                    }}
                  />
                );
              })
            : null}
          {pinPx ? (
            <View style={{ position: 'absolute', left: pinPx.x - 18, top: pinPx.y - 36 }}>
              <Ionicons name="location-sharp" size={36} color={colors.brand} />
            </View>
          ) : null}
        </View>
        <View
          style={{
            position: 'absolute',
            right: spacing.sm,
            top: spacing.sm,
            gap: spacing.xs,
          }}
        >
          {(
            [
              ['add', 'Zoom in', 1],
              ['remove', 'Zoom out', -1],
            ] as const
          ).map(([icon, label, d]) => (
            <Pressable
              key={icon}
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={() => zoomBy(d)}
              style={{
                width: 40,
                height: 40,
                borderRadius: radius.md,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#BDBDC2',
              }}
            >
              <Ionicons name={icon} size={22} color="#0A0A0A" />
            </Pressable>
          ))}
        </View>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            bottom: 0,
            paddingHorizontal: 6,
            paddingVertical: 2,
            backgroundColor: 'rgba(255,255,255,0.8)',
          }}
        >
          <Text variant="caption" style={{ color: '#0A0A0A', fontSize: 10, lineHeight: 12 }}>
            © OpenStreetMap contributors
          </Text>
        </View>
      </View>
      <Text variant="caption" color="textMuted">
        The red circle is the campus boundary. Black dots are suggested spots.
      </Text>
    </View>
  );
}
