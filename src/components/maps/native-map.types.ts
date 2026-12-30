import type { MapPoint, MapRegion } from './maplibre-config';

export interface NativeMapCircle {
  id: string;
  testID?: string;
  center: MapPoint;
  radiusM: number;
  strokeColor: string;
  fillColor: string;
  strokeWidth?: number;
}

export interface NativeMapMarker {
  id: string;
  testID?: string;
  coordinate: MapPoint;
  title?: string;
  description?: string;
  color: string;
  draggable?: boolean;
  selected?: boolean;
  onPress?: () => void;
  onDragEnd?: (point: MapPoint) => void;
}

export interface NativeMapRef {
  animateToRegion: (region: MapRegion, durationMs?: number) => void;
}

export interface NativeMapProps {
  testID?: string;
  initialRegion: MapRegion;
  /** Controlled region for static/preview maps. */
  region?: MapRegion;
  scheme: 'light' | 'dark';
  scrollEnabled?: boolean;
  zoomEnabled?: boolean;
  onPress?: (point: MapPoint) => void;
  circles?: readonly NativeMapCircle[];
  markers?: readonly NativeMapMarker[];
}
