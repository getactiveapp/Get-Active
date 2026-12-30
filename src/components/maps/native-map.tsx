import { forwardRef, useImperativeHandle, useRef } from 'react';
import { StyleSheet } from 'react-native';
import MapView, {
  Circle,
  Marker,
  type MapPressEvent,
  type MarkerDragStartEndEvent,
} from 'react-native-maps';

import { nativeMapProvider } from './helpers';
import type { NativeMapProps, NativeMapRef } from './native-map.types';

/**
 * Default / iOS map surface backed by react-native-maps (Apple Maps on iOS, $0, no API key).
 * Android resolves native-map.android.tsx (MapLibre Native + OpenFreeMap) instead.
 */
export const NativeMap = forwardRef<NativeMapRef, NativeMapProps>(function NativeMap(
  {
    testID,
    initialRegion,
    region,
    scheme,
    scrollEnabled = true,
    zoomEnabled = true,
    onPress,
    circles = [],
    markers = [],
  },
  ref,
) {
  const mapRef = useRef<MapView | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      animateToRegion: (nextRegion, durationMs = 250) => {
        mapRef.current?.animateToRegion(nextRegion, durationMs);
      },
    }),
    [],
  );

  function handleMapPress(e: MapPressEvent) {
    if (!onPress) return;
    const coord = e.nativeEvent?.coordinate;
    if (coord) onPress({ latitude: coord.latitude, longitude: coord.longitude });
  }

  return (
    <MapView
      ref={mapRef}
      testID={testID}
      provider={nativeMapProvider()}
      style={StyleSheet.absoluteFill}
      initialRegion={region ? undefined : initialRegion}
      region={region}
      userInterfaceStyle={scheme}
      onPress={onPress ? handleMapPress : undefined}
      scrollEnabled={scrollEnabled}
      zoomEnabled={zoomEnabled}
      pitchEnabled={false}
      rotateEnabled={false}
      toolbarEnabled={false}
    >
      {circles.map((c) => (
        <Circle
          key={c.id}
          testID={c.testID}
          center={c.center}
          radius={c.radiusM}
          strokeColor={c.strokeColor}
          fillColor={c.fillColor}
          strokeWidth={c.strokeWidth ?? 1.5}
        />
      ))}
      {markers.map((m) => (
        <Marker
          key={m.id}
          testID={m.testID}
          coordinate={m.coordinate}
          title={m.title}
          description={m.description}
          pinColor={m.color}
          draggable={m.draggable}
          onPress={m.onPress}
          onDragEnd={
            m.onDragEnd
              ? (e: MarkerDragStartEndEvent) => {
                  const coord = e.nativeEvent?.coordinate;
                  if (coord)
                    m.onDragEnd?.({ latitude: coord.latitude, longitude: coord.longitude });
                }
              : undefined
          }
        />
      ))}
    </MapView>
  );
});
