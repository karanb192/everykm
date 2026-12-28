import { clamp, simplifyPath } from './geo';
import { isTransportMode } from './modes';
import { isHexColor } from './palette';
import {
  ASPECT_RATIOS,
  MAP_STYLES,
  PALETTE_IDS,
  STAT_KEYS,
  type LngLat,
  type Place,
  type Project,
  type Settings,
  type StatKey,
  type Stop,
  type TransportMode,
  type Trip,
} from './types';

export const DEFAULT_SETTINGS: Settings = {
  mapStyle: 'satellite-globe',
  globe: true,
  aspect: '9:16',
  duration: 24,
  palette: 'neon-prism',
  lineWidth: 5,
  glow: 0.7,
  arc: 0.5,
  showLabels: true,
  showFlags: true,
  showCounter: true,
  showTripCard: true,
  showEndCard: true,
  showCountryReveal: false,
  showMapLabels: false,
  showCredit: true,
  cameraMode: 'follow',
  pitch: 35,
  orbit: 16,
  zoomOffset: 0,
  terrain3d: false,
  terrainExaggeration: 1.5,
  marker: 'vehicle',
  avatar: undefined,
  title: 'MY 2026, MAPPED',
  year: '2026',
  subtitle: '',
  endCardStyle: 'dark',
  endStats: ['trips', 'places', 'countries'],
  unit: 'km',
};

export const LIMITS = {
  duration: [4, 180],
  lineWidth: [1, 14],
  pitch: [0, 70],
  orbit: [-180, 180],
  zoomOffset: [-2.5, 2.5],
  terrainExaggeration: [0.5, 3],
  maxTrackPoints: 1500,
  /** A recorded track longer than this is sampled down before it is thinned, to bound the work. */
  maxTrackInput: 200_000,
  maxTrips: 300,
  maxStops: 200,
} as const;

let counter = 0;
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
}

export function createStop(place: Place, mode?: TransportMode): Stop {
  const stop: Stop = { id: uid('s'), name: place.name, lat: place.lat, lng: place.lng };
  if (place.countryCode) stop.countryCode = place.countryCode.toUpperCase();
  if (place.country) stop.country = place.country;
  if (place.region) stop.region = place.region;
  if (mode) stop.mode = mode;
  return stop;
}

export function createTrip(places: Place[], mode: TransportMode = 'car', title?: string): Trip {
  const trip: Trip = { id: uid('t'), mode, stops: places.map((p) => createStop(p)) };
  if (title) trip.title = title;
  return trip;
}

export function createProject(trips: Trip[] = [], settings: Partial<Settings> = {}, name = 'My travel recap'): Project {
  return { version: 1, name, trips, settings: { ...DEFAULT_SETTINGS, ...settings } };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, range?: readonly [number, number]): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return range ? clamp(n, range[0], range[1]) : n;
};
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown, fallback: string, max = 120): string => (typeof v === 'string' ? v.slice(0, max) : fallback);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : fallback;

export function normalizeSettings(input: unknown): Settings {
  const s = isRecord(input) ? input : {};
  const d = DEFAULT_SETTINGS;
  const stats = Array.isArray(s.endStats)
    ? [...new Set(s.endStats.filter((k): k is StatKey => (STAT_KEYS as readonly string[]).includes(k as string)))]
    : d.endStats;
  const avatar = typeof s.avatar === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/.test(s.avatar) ? s.avatar : undefined;
  return {
    mapStyle: oneOf(s.mapStyle, MAP_STYLES, d.mapStyle),
    globe: bool(s.globe, s.mapStyle === undefined ? d.globe : s.mapStyle === 'satellite-globe'),
    aspect: oneOf(s.aspect, ASPECT_RATIOS, d.aspect),
    duration: num(s.duration, d.duration, LIMITS.duration),
    palette: oneOf(s.palette, PALETTE_IDS, d.palette),
    lineWidth: num(s.lineWidth, d.lineWidth, LIMITS.lineWidth),
    glow: num(s.glow, d.glow, [0, 1]),
    arc: num(s.arc, d.arc, [0, 1]),
    showLabels: bool(s.showLabels, d.showLabels),
    showFlags: bool(s.showFlags, d.showFlags),
    showCounter: bool(s.showCounter, d.showCounter),
    showTripCard: bool(s.showTripCard, d.showTripCard),
    showEndCard: bool(s.showEndCard, d.showEndCard),
    showCountryReveal: bool(s.showCountryReveal, d.showCountryReveal),
    showMapLabels: bool(s.showMapLabels, d.showMapLabels),
    showCredit: bool(s.showCredit, d.showCredit),
    cameraMode: oneOf(s.cameraMode, ['follow', 'overview'] as const, d.cameraMode),
    pitch: num(s.pitch, d.pitch, LIMITS.pitch),
    orbit: num(s.orbit, d.orbit, LIMITS.orbit),
    zoomOffset: num(s.zoomOffset, d.zoomOffset, LIMITS.zoomOffset),
    terrain3d: bool(s.terrain3d, d.terrain3d),
    terrainExaggeration: num(s.terrainExaggeration, d.terrainExaggeration, LIMITS.terrainExaggeration),
    marker: oneOf(s.marker, ['vehicle', 'avatar'] as const, d.marker),
    avatar,
    title: str(s.title, d.title, 60),
    year: str(s.year, d.year, 12),
    subtitle: str(s.subtitle, d.subtitle, 60),
    endCardStyle: oneOf(s.endCardStyle, ['glass', 'dark'] as const, d.endCardStyle),
    endStats: stats.slice(0, 3),
    unit: oneOf(s.unit, ['km', 'mi'] as const, d.unit),
  };
}

function normalizeStop(input: unknown): Stop | null {
  if (!isRecord(input)) return null;
  const lat = num(input.lat, NaN);
  const lng = num(input.lng ?? input.lon, NaN);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 540) return null;
  const stop: Stop = {
    id: typeof input.id === 'string' && input.id ? input.id : uid('s'),
    name: str(input.name, 'Stop', 80).trim() || 'Stop',
    lat,
    lng,
  };
  if (typeof input.countryCode === 'string' && /^[a-z]{2}$/i.test(input.countryCode)) stop.countryCode = input.countryCode.toUpperCase();
  if (typeof input.country === 'string' && input.country) stop.country = input.country.slice(0, 60);
  if (typeof input.region === 'string' && input.region) stop.region = input.region.slice(0, 60);
  if (isTransportMode(input.mode)) stop.mode = input.mode;
  return stop;
}

function coordinate(value: unknown): number {
  // Number(null), Number(false) and Number('') are all 0, so only real numbers and numeric text count.
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

function normalizeTrack(input: unknown): LngLat[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const step = Math.ceil(input.length / LIMITS.maxTrackInput);
  const sampled = step > 1 ? input.filter((_, i) => i % step === 0 || i === input.length - 1) : input;
  const points: LngLat[] = [];
  for (const p of sampled) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const lng = coordinate(p[0]);
    const lat = coordinate(p[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 540) points.push([lng, lat]);
  }
  if (points.length < 2) return undefined;
  // Oversized tracks are thinned, never cut short: the route must still reach its last stop.
  return points.length > LIMITS.maxTrackPoints ? simplifyPath(points, 0.01, LIMITS.maxTrackPoints) : points;
}

/** The first and last items always stay; the ones between are sampled evenly. */
export function thinList<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  if (max < 2) return items.slice(0, max);
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]);
}

/**
 * Brings a trip down to the stop limit. The line through all of its stops is kept as the trip's
 * track first, so dropping a stop never shortens or straightens the route.
 */
export function capStops(trip: Trip, max: number = LIMITS.maxStops): { trip: Trip; dropped: number } {
  if (trip.stops.length <= max) return { trip, dropped: 0 };
  const track = trip.track ?? trip.stops.map((stop): LngLat => [stop.lng, stop.lat]);
  return {
    trip: { ...trip, stops: thinList(trip.stops, max), track, trackSource: trip.trackSource ?? 'gpx' },
    dropped: trip.stops.length - max,
  };
}

/** How much of a raw project `normalizeProject` will cut, so the app can say so. */
export function cutByLimits(input: unknown): { trips: number; stops: number } {
  const offered = isRecord(input) && Array.isArray(input.trips) ? input.trips : [];
  let stops = 0;
  for (const trip of offered.slice(0, LIMITS.maxTrips)) {
    if (isRecord(trip) && Array.isArray(trip.stops)) stops += Math.max(0, trip.stops.length - LIMITS.maxStops);
  }
  return { trips: Math.max(0, offered.length - LIMITS.maxTrips), stops };
}

/**
 * Says which limit an edit would newly break. Work that is already past a limit can still be
 * edited and saved; it just cannot grow further.
 */
export function growthPastLimits(previous: Project, next: Project): 'trips' | 'stops' | null {
  if (next.trips.length > LIMITS.maxTrips && next.trips.length > previous.trips.length) return 'trips';
  for (const trip of next.trips) {
    if (trip.stops.length <= LIMITS.maxStops) continue;
    const before = previous.trips.find((t) => t.id === trip.id)?.stops.length ?? 0;
    if (trip.stops.length > before) return 'stops';
  }
  return null;
}

export interface NormalizeOptions {
  /**
   * False for the user's own saved work. The trip and stop limits bound what a link or a file
   * can bring in; they must never trim what is already here.
   */
  caps?: boolean;
}

export function normalizeTrip(input: unknown, { caps = true }: NormalizeOptions = {}): Trip | null {
  if (!isRecord(input)) return null;
  const offered = Array.isArray(input.stops) ? input.stops : [];
  const stops = (caps ? offered.slice(0, LIMITS.maxStops) : offered).map(normalizeStop).filter((s): s is Stop => s !== null);
  const trip: Trip = {
    id: typeof input.id === 'string' && input.id ? input.id : uid('t'),
    mode: isTransportMode(input.mode) ? input.mode : 'car',
    stops,
  };
  const title = str(input.title, '', 80).trim();
  if (title) trip.title = title;
  if (isHexColor(input.color)) trip.color = input.color;
  const track = normalizeTrack(input.track);
  if (track && stops.length >= 2) {
    trip.track = track;
    trip.trackSource = input.trackSource === 'roads' ? 'roads' : 'gpx';
  }
  return trip;
}

/** Turns untrusted input (imported JSON, a share link, old saved state) into a valid project. */
export function normalizeProject(input: unknown, options: NormalizeOptions = {}): Project {
  const caps = options.caps ?? true;
  const p = isRecord(input) ? input : {};
  const seen = new Set<string>();
  const dedupe = <T extends { id: string }>(item: T, prefix: string): T => {
    if (seen.has(item.id)) item.id = uid(prefix);
    seen.add(item.id);
    return item;
  };
  const offered = Array.isArray(p.trips) ? p.trips : [];
  const trips = (caps ? offered.slice(0, LIMITS.maxTrips) : offered)
    .map((trip) => normalizeTrip(trip, options))
    .filter((t): t is Trip => t !== null)
    .map((t) => {
      dedupe(t, 't');
      t.stops.forEach((s) => dedupe(s, 's'));
      return t;
    });
  return {
    version: 1,
    name: str(p.name, 'My travel recap', 80).trim() || 'My travel recap',
    trips,
    settings: normalizeSettings(p.settings),
  };
}

/** Compact on purpose: indented, a large map's file would be twice the size Import accepts. */
export function serializeProject(project: Project): string {
  return JSON.stringify(project);
}
