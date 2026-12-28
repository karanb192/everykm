/** [longitude, latitude] in degrees. Longitudes in a path may run past ±180 so the path stays continuous. */
export type LngLat = [number, number];

export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export const TRANSPORT_MODES = ['plane', 'train', 'car', 'motorcycle', 'bus', 'ship', 'walk', 'avatar'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export interface Place {
  name: string;
  lat: number;
  lng: number;
  countryCode?: string;
  country?: string;
  region?: string;
}

export interface Stop extends Place {
  id: string;
  /** Transport used to arrive at this stop. Falls back to the trip's mode. */
  mode?: TransportMode;
}

export interface Trip {
  id: string;
  title?: string;
  mode: TransportMode;
  color?: string;
  stops: Stop[];
  /** Real route geometry (GPX track or road snap). Replaces the generated arcs when present. */
  track?: LngLat[];
  trackSource?: 'gpx' | 'roads';
  /**
   * Only on a road route of a trip that also flies, where `track` holds the ground stretches
   * alone: the position in `track` where each stretch after the first starts.
   */
  trackCuts?: number[];
}

export const MAP_STYLES = ['satellite-globe', 'dark-terrain', 'light-atlas'] as const;
export type MapStyleId = (typeof MAP_STYLES)[number];

export const ASPECT_RATIOS = ['9:16', '16:9', '1:1'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export const PALETTE_IDS = ['neon-prism', 'sunset-gold', 'ocean-cyan', 'minimal-white'] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];

export type CameraMode = 'follow' | 'overview';
export type MarkerStyle = 'vehicle' | 'avatar';
export type EndCardStyle = 'glass' | 'dark';
export type DistanceUnit = 'km' | 'mi';

export const STAT_KEYS = ['trips', 'places', 'countries', 'regions'] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export interface Settings {
  mapStyle: MapStyleId;
  globe: boolean;
  aspect: AspectRatio;
  /** Total video length in seconds, end card included. */
  duration: number;
  palette: PaletteId;
  lineWidth: number;
  /** 0..1 */
  glow: number;
  /** 0..1, how far generated arcs bow away from the straight great circle. */
  arc: number;
  showLabels: boolean;
  showFlags: boolean;
  showCounter: boolean;
  showTripCard: boolean;
  showEndCard: boolean;
  showCountryReveal: boolean;
  showMapLabels: boolean;
  showCredit: boolean;
  cameraMode: CameraMode;
  pitch: number;
  /** Degrees the camera rotates over the whole video. */
  orbit: number;
  zoomOffset: number;
  terrain3d: boolean;
  terrainExaggeration: number;
  marker: MarkerStyle;
  /** Data URL of a custom traveller avatar. Not included in share links. */
  avatar?: string;
  title: string;
  year: string;
  subtitle: string;
  endCardStyle: EndCardStyle;
  endStats: StatKey[];
  unit: DistanceUnit;
}

export interface Project {
  version: 1;
  name: string;
  trips: Trip[];
  settings: Settings;
}
