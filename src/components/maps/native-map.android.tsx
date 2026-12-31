import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
  ViewAnnotation,
  type CameraRef,
  type PressEvent,
  type ViewAnnotationEvent,
} from '@maplibre/maplibre-react-native';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text as RNText, View, type NativeSyntheticEvent } from 'react-native';

import {
  OPENFREEMAP_ATTRIBUTION,
  circlePolygonGeoJSON,
  mapLibreStyleForScheme,
  regionToZoom,
} from './maplibre-config';
import type { NativeMapProps, NativeMapRef } from './native-map.types';

/**
 * Pure-View teardrop map pin so Android ViewAnnotation bitmaps render immediately without
 * waiting on an icon font.
 */
function MapPinBadge({
  color,
  selected,
  testID,
}: {
  color: string;
  selected?: boolean;
  testID?: string;
}) {
  const size = selected ? 30 : 24;
  return (
    <View testID={testID} style={styles.pinWrap} collapsable={false}>
      <View
        style={[
          styles.pinHead,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
          },
        ]}
      >
        <View style={styles.pinDot} />
      </View>
      <View
        style={[
          styles.pinTip,
          {
            borderTopColor: color,
          },
        ]}
      />
    </View>
  );
}

/**
 * Android map surface backed by MapLibre Native + OpenFreeMap vector tiles ($0, no API key,
 * no Google Maps SDK). Supports light & dark styles, geodesic circles, interactive pins,
 * draggable annotations, camera animation, and required OpenStreetMap / OpenMapTiles attribution.
 */
export const NativeMap = forwardRef<NativeMapRef, NativeMapProps>(function NativeMapAndroid(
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
  const cameraRef = useRef<CameraRef | null>(null);
  const [tileError, setTileError] = useState(false);
  const startRegion = region ?? initialRegion;
  const mapStyle = mapLibreStyleForScheme(scheme);

  const initialViewState = useMemo(
    () => ({
      center: [startRegion.longitude, startRegion.latitude] as [number, number],
      zoom: regionToZoom(startRegion),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (!region) return;
    void cameraRef.current?.setStop({
      center: [region.longitude, region.latitude],
      zoom: regionToZoom(region),
      duration: 0,
    });
  }, [region]);

  useImperativeHandle(
    ref,
    () => ({
      animateToRegion: (nextRegion, durationMs = 250) => {
        void cameraRef.current?.setStop({
          center: [nextRegion.longitude, nextRegion.latitude],
          zoom: regionToZoom(nextRegion),
          duration: durationMs,
          easing: 'ease',
        });
      },
    }),
    [],
  );

  function handleMapPress(e: NativeSyntheticEvent<PressEvent>) {
    if (!onPress) return;
    const lngLat = e.nativeEvent?.lngLat;
    if (!lngLat) return;
    onPress({ latitude: lngLat[1], longitude: lngLat[0] });
  }

  return (
    <View style={StyleSheet.absoluteFill}>
      <Map
        testID={testID}
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        onDidFailLoadingMap={() => setTileError(true)}
        onDidFinishLoadingMap={() => setTileError(false)}
        dragPan={scrollEnabled}
        touchZoom={zoomEnabled}
        doubleTapZoom={zoomEnabled}
        doubleTapHoldZoom={zoomEnabled}
        touchPitch={false}
        touchRotate={false}
        compass={false}
        logo={false}
        attribution
        attributionPosition={{ bottom: 4, right: 4 }}
        onPress={onPress ? handleMapPress : undefined}
      >
        <Camera ref={cameraRef} initialViewState={initialViewState} />

        {circles.map((c) => {
          const data = circlePolygonGeoJSON(c.center, c.radiusM);
          return (
            <GeoJSONSource key={c.id} id={`circle-src-${c.id}`} testID={c.testID} data={data}>
              <Layer id={`circle-fill-${c.id}`} type="fill" paint={{ 'fill-color': c.fillColor }} />
              <Layer
                id={`circle-line-${c.id}`}
                type="line"
                paint={{
                  'line-color': c.strokeColor,
                  'line-width': c.strokeWidth ?? 1.5,
                }}
              />
            </GeoJSONSource>
          );
        })}

        {markers.map((m) =>
          m.draggable ? (
            <ViewAnnotation
              key={m.id}
              id={m.id}
              lngLat={[m.coordinate.longitude, m.coordinate.latitude]}
              title={m.title}
              snippet={m.description}
              draggable
              anchor="bottom"
              onPress={m.onPress ? () => m.onPress?.() : undefined}
              onDragEnd={
                m.onDragEnd
                  ? (e: NativeSyntheticEvent<ViewAnnotationEvent>) => {
                      const lngLat = e.nativeEvent?.lngLat;
                      if (lngLat) {
                        m.onDragEnd?.({ latitude: lngLat[1], longitude: lngLat[0] });
                      }
                    }
                  : undefined
              }
            >
              <MapPinBadge color={m.color} selected={m.selected} testID={m.testID} />
            </ViewAnnotation>
          ) : (
            <Marker
              key={m.id}
              id={m.id}
              lngLat={[m.coordinate.longitude, m.coordinate.latitude]}
              anchor="bottom"
              onPress={m.onPress ? () => m.onPress?.() : undefined}
            >
              <MapPinBadge color={m.color} selected={m.selected} testID={m.testID} />
            </Marker>
          ),
        )}
      </Map>

      {tileError ? (
        <View
          testID="map-tile-error"
          style={[
            styles.tileErrorBanner,
            {
              backgroundColor:
                scheme === 'dark' ? 'rgba(10, 10, 10, 0.92)' : 'rgba(255, 255, 255, 0.96)',
            },
          ]}
        >
          <RNText
            style={[styles.tileErrorText, { color: scheme === 'dark' ? '#FFFFFF' : '#111111' }]}
          >
            Map tiles couldn’t load right now. Check your connection and try again.
          </RNText>
        </View>
      ) : null}

      <View
        pointerEvents="none"
        testID="maplibre-attribution"
        style={[
          styles.attributionBadge,
          {
            backgroundColor:
              scheme === 'dark' ? 'rgba(10, 10, 10, 0.72)' : 'rgba(255, 255, 255, 0.82)',
          },
        ]}
      >
        <RNText
          style={[styles.attributionText, { color: scheme === 'dark' ? '#E5E5E5' : '#262626' }]}
          numberOfLines={1}
        >
          {OPENFREEMAP_ATTRIBUTION}
        </RNText>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  pinWrap: {
    alignItems: 'center',
  },
  pinHead: {
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  pinDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#FFFFFF',
  },
  pinTip: {
    width: 0,
    height: 0,
    marginTop: -2,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  tileErrorBanner: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#EC261C',
  },
  tileErrorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  attributionBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  attributionText: {
    fontSize: 9,
    lineHeight: 12,
  },
});
