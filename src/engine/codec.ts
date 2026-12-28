import LZString from 'lz-string';
import { inflateLink } from './inflate';
import { DEFAULT_SETTINGS, LIMITS, normalizeProject } from './project';
import { TRANSPORT_MODES, type LngLat, type Project, type Settings, type Stop } from './types';

const PREFIX = 'r1.';

/**
 * How big a link may be. `encodedChars` covers about seventy trips with full road tracks, and
 * `jsonChars` is what such a link unpacks to, with room to spare. A link over either is refused.
 */
export const LINK_LIMITS: LinkLimits = { encodedChars: 400_000, jsonChars: 5_000_000 };

export interface LinkLimits {
  encodedChars: number;
  jsonChars: number;
}

/**
 * A link leaves out every setting that equals its value here, so these are frozen for the "r1."
 * format. When an app default changes, pin the old value here, or every link already shared
 * would quietly change with it.
 */
export const LINK_DEFAULTS: Settings = { ...DEFAULT_SETTINGS, showCredit: false };

/** Google encoded-polyline format, [lng, lat] in and out. */
export function encodePolyline(points: LngLat[], precision = 5): string {
  const factor = 10 ** precision;
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  const write = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of points) {
    const iLat = Math.round(lat * factor);
    const iLng = Math.round(lng * factor);
    write(iLat - prevLat);
    write(iLng - prevLng);
    prevLat = iLat;
    prevLng = iLng;
  }
  return out;
}

export function decodePolyline(text: string, precision = 5): LngLat[] {
  const factor = 10 ** precision;
  const points: LngLat[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const read = (): number | null => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= text.length) return null;
      byte = text.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) {
    const dLat = read();
    const dLng = read();
    if (dLat === null || dLng === null) break;
    lat += dLat;
    lng += dLng;
    points.push([lng / factor, lat / factor]);
  }
  return points;
}

type CompactStop = [name: string, lat: number, lng: number, cc?: string | 0, region?: string | 0, mode?: number];

interface CompactTrip {
  n?: string;
  m: number;
  c?: string;
  s: CompactStop[];
  k?: string;
  r?: 1;
  /** Where each ground stretch after the first starts in the track of a road route that also flies. */
  g?: number[];
}

interface CompactProject {
  v: 1;
  n: string;
  s: Partial<Settings>;
  t: CompactTrip[];
}

const round = (n: number): number => Math.round(n * 1e5) / 1e5;

function compactStop(stop: Stop): CompactStop {
  const out: CompactStop = [stop.name, round(stop.lat), round(stop.lng)];
  if (stop.countryCode || stop.region || stop.mode) out.push(stop.countryCode ?? 0);
  if (stop.region || stop.mode) out.push(stop.region ?? 0);
  if (stop.mode) out.push(TRANSPORT_MODES.indexOf(stop.mode));
  return out;
}

function compactProject(project: Project): CompactProject {
  const settings: Partial<Settings> = {};
  for (const key of Object.keys(LINK_DEFAULTS) as Array<keyof Settings>) {
    if (key === 'avatar') continue;
    const value = project.settings[key];
    if (JSON.stringify(value) !== JSON.stringify(LINK_DEFAULTS[key])) (settings as Record<string, unknown>)[key] = value;
  }
  return {
    v: 1,
    n: project.name,
    s: settings,
    t: project.trips.map((trip) => {
      const out: CompactTrip = { m: TRANSPORT_MODES.indexOf(trip.mode), s: trip.stops.map(compactStop) };
      if (trip.title) out.n = trip.title;
      if (trip.color) out.c = trip.color;
      if (trip.track && trip.track.length >= 2) {
        out.k = encodePolyline(trip.track);
        if (trip.trackSource === 'roads') out.r = 1;
        if (trip.trackCuts) out.g = trip.trackCuts;
      }
      return out;
    }),
  };
}

function expandProject(compact: CompactProject): unknown {
  // Cut to the trip limit before any track is unpacked, so the limit bounds the work too.
  const trips = (Array.isArray(compact.t) ? compact.t.slice(0, LIMITS.maxTrips) : []).map((t) => ({
    title: t.n,
    mode: TRANSPORT_MODES[t.m] ?? 'car',
    color: t.c,
    stops: (Array.isArray(t.s) ? t.s : []).map((s) => ({
      name: s[0],
      lat: s[1],
      lng: s[2],
      countryCode: s[3] || undefined,
      region: s[4] || undefined,
      mode: typeof s[5] === 'number' ? TRANSPORT_MODES[s[5]] : undefined,
    })),
    track: typeof t.k === 'string' ? decodePolyline(t.k) : undefined,
    trackSource: t.r === 1 ? 'roads' : 'gpx',
    trackCuts: Array.isArray(t.g) ? t.g : undefined,
  }));
  return { name: compact.n, settings: { ...LINK_DEFAULTS, ...(compact.s ?? {}) }, trips };
}

/** Compact, URL-safe project string for share links. The custom avatar image is left out. */
export function encodeProject(project: Project): string {
  return PREFIX + LZString.compressToEncodedURIComponent(JSON.stringify(compactProject(project)));
}

/**
 * Like `encodeProject`, but null for a map that `decodeProject` would not open again. The link
 * is opened here to find out, so the two can never disagree about a limit.
 */
export function encodeLink(project: Project, limits: LinkLimits = LINK_LIMITS): string | null {
  const encoded = encodeProject(project);
  const reopened = decodeProject(encoded, limits);
  if (!reopened || reopened.trips.length !== project.trips.length) return null;
  return reopened.trips.every((trip, i) => trip.stops.length === project.trips[i].stops.length) ? encoded : null;
}

/** Reverse of `encodeProject`. Returns null for anything that is not a valid share string. */
export function decodeProject(encoded: string, limits: LinkLimits = LINK_LIMITS): Project | null {
  try {
    if (!encoded.startsWith(PREFIX) || encoded.length - PREFIX.length > limits.encodedChars) return null;
    const json = inflateLink(encoded.slice(PREFIX.length), limits.jsonChars);
    if (!json) return null;
    const compact = JSON.parse(json) as CompactProject;
    if (!compact || typeof compact !== 'object' || compact.v !== 1) return null;
    return normalizeProject(expandProject(compact));
  } catch {
    return null;
  }
}
