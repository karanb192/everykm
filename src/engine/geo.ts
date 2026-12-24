import type { Bounds, LngLat } from './types';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export const EARTH_RADIUS_KM = 6371.0088;
export const KM_PER_MILE = 1.609344;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLng = (b[0] - a[0]) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial compass bearing from a to b, 0..360 with 0 = north. */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const phi1 = a[1] * RAD;
  const phi2 = b[1] * RAD;
  const dLng = (b[0] - a[0]) * RAD;
  const y = Math.sin(dLng) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);
  return (Math.atan2(y, x) * DEG + 360) % 360;
}

/** Point reached by travelling `km` from `p` on the given bearing. Longitude is not wrapped. */
export function destinationPoint(p: LngLat, bearing: number, km: number): LngLat {
  const delta = km / EARTH_RADIUS_KM;
  const theta = bearing * RAD;
  const phi1 = p[1] * RAD;
  const sinPhi2 = Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(clamp(sinPhi2, -1, 1));
  const lambda2 =
    p[0] * RAD +
    Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * sinPhi2);
  return [lambda2 * DEG, phi2 * DEG];
}

/** Spherical interpolation between a and b. Result longitude is within ±180. */
export function interpolateGreatCircle(a: LngLat, b: LngLat, f: number): LngLat {
  const phi1 = a[1] * RAD;
  const phi2 = b[1] * RAD;
  const lambda1 = a[0] * RAD;
  const lambda2 = b[0] * RAD;
  const d = haversineKm(a, b) / EARTH_RADIUS_KM;
  const sinD = Math.sin(d);
  if (d < 1e-12 || Math.abs(sinD) < 1e-12) return [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];
  const A = Math.sin((1 - f) * d) / sinD;
  const B = Math.sin(f * d) / sinD;
  const x = A * Math.cos(phi1) * Math.cos(lambda1) + B * Math.cos(phi2) * Math.cos(lambda2);
  const y = A * Math.cos(phi1) * Math.sin(lambda1) + B * Math.cos(phi2) * Math.sin(lambda2);
  const z = A * Math.sin(phi1) + B * Math.sin(phi2);
  return [Math.atan2(y, x) * DEG, Math.atan2(z, Math.sqrt(x * x + y * y)) * DEG];
}

/** Shifts longitudes by whole turns so consecutive points never jump more than 180 degrees. */
export function unwrapPath(points: LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  let prev: number | undefined;
  for (const [lng, lat] of points) {
    let next = lng;
    if (prev !== undefined) next = lng + 360 * Math.round((prev - lng) / 360);
    out.push([next, lat]);
    prev = next;
  }
  return out;
}

export interface ArcOptions {
  segments?: number;
  /**
   * Sideways bulge as a fraction of the leg length. Positive bows to the right of travel.
   * The bulge is cosmetic: distances always use the true great circle.
   */
  bow?: number;
}

/** Great-circle path from a to b as an unwrapped polyline, optionally bowed sideways. */
export function greatCircleArc(a: LngLat, b: LngLat, options: ArcOptions = {}): LngLat[] {
  const km = haversineKm(a, b);
  if (km < 1e-6) return [[a[0], a[1]], [a[0], a[1]]];
  const n = Math.max(2, Math.round(options.segments ?? clamp(Math.ceil(km / 25), 24, 96)));
  const bow = options.bow ?? 0;
  const points: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    let p = interpolateGreatCircle(a, b, f);
    const offset = bow * km * Math.sin(Math.PI * f);
    if (i > 0 && i < n && Math.abs(offset) > 1e-9) {
      p = destinationPoint(p, bearingDeg(p, b) + 90, offset);
    }
    points.push(p);
  }
  points[0] = [a[0], a[1]];
  points[n] = [wrapLng(b[0]), b[1]];
  return unwrapPath(points);
}

export function cumulativeKm(points: LngLat[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + haversineKm(points[i - 1], points[i]));
  return out;
}

export function pathLengthKm(points: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineKm(points[i - 1], points[i]);
  return total;
}

export function boundsOf(points: LngLat[]): Bounds | null {
  if (points.length === 0) return null;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of points) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return { west, south, east, north };
}

export function unionBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b;
  if (!b) return a;
  return {
    west: Math.min(a.west, b.west),
    south: Math.min(a.south, b.south),
    east: Math.max(a.east, b.east),
    north: Math.max(a.north, b.north),
  };
}

const MAX_MERCATOR_LAT = 85.051129;

/** Web Mercator, both axes 0..1 with y growing south. x keeps going past 1 for unwrapped longitudes. */
export function mercatorX(lng: number): number {
  return (lng + 180) / 360;
}

export function mercatorY(lat: number): number {
  const phi = clamp(lat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT) * RAD;
  return (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2;
}

export function lngFromMercatorX(x: number): number {
  return x * 360 - 180;
}

export function latFromMercatorY(y: number): number {
  return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * DEG;
}

/** Straight-line blend in Mercator space, which is what a flat map camera pans along. */
export function mixLngLat(a: LngLat, b: LngLat, t: number): LngLat {
  return [
    lngFromMercatorX(lerp(mercatorX(a[0]), mercatorX(b[0]), t)),
    latFromMercatorY(lerp(mercatorY(a[1]), mercatorY(b[1]), t)),
  ];
}

/**
 * Douglas-Peucker simplification with the tolerance in kilometres. When `maxPoints` is set the
 * tolerance grows until the result fits, so a long GPX track cannot stall the renderer.
 */
export function simplifyPath(points: LngLat[], toleranceKm: number, maxPoints?: number): LngLat[] {
  if (points.length <= 2) return points.map((p) => [p[0], p[1]]);
  const meanLat = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  const kx = 111.32 * Math.cos(meanLat * RAD);
  const ky = 110.574;
  const xs = points.map((p) => p[0] * kx);
  const ys = points.map((p) => p[1] * ky);

  const run = (tolerance: number): number[] => {
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack: Array<[number, number]> = [[0, points.length - 1]];
    const tol2 = tolerance * tolerance;
    while (stack.length) {
      const [first, last] = stack.pop()!;
      const dx = xs[last] - xs[first];
      const dy = ys[last] - ys[first];
      const len2 = dx * dx + dy * dy;
      let worst = -1;
      let worstDist = tol2;
      for (let i = first + 1; i < last; i++) {
        let px = xs[i] - xs[first];
        let py = ys[i] - ys[first];
        if (len2 > 0) {
          const t = clamp((px * dx + py * dy) / len2, 0, 1);
          px -= t * dx;
          py -= t * dy;
        }
        const dist = px * px + py * py;
        if (dist > worstDist) {
          worstDist = dist;
          worst = i;
        }
      }
      if (worst >= 0) {
        keep[worst] = 1;
        stack.push([first, worst], [worst, last]);
      }
    }
    const indices: number[] = [];
    for (let i = 0; i < keep.length; i++) if (keep[i]) indices.push(i);
    return indices;
  };

  let tolerance = Math.max(0, toleranceKm);
  let indices = run(tolerance);
  if (maxPoints !== undefined && maxPoints >= 2) {
    let guard = 0;
    while (indices.length > maxPoints && guard++ < 60) {
      tolerance = tolerance > 0 ? tolerance * 1.5 : 0.01;
      indices = run(tolerance);
    }
  }
  return indices.map((i) => [points[i][0], points[i][1]]);
}

/** Index of the path point closest to `target`, searching from `fromIndex` onward. */
export function nearestPointIndex(points: LngLat[], target: LngLat, fromIndex = 0): number {
  let best = fromIndex;
  let bestKm = Infinity;
  for (let i = fromIndex; i < points.length; i++) {
    const d = haversineKm(points[i], target);
    if (d < bestKm) {
      bestKm = d;
      best = i;
    }
  }
  return best;
}

export interface PathSnap {
  /** Segment the target projects onto, as the index of its first point. */
  index: number;
  /** Position along that segment, 0..1. */
  t: number;
  point: LngLat;
  km: number;
}

/**
 * Closest point on a polyline (on its segments, not only its vertices) to `target`.
 * `fromSegment` restricts the search to segments at or after that index, which keeps stops in
 * travel order. The target is compared against the world copy nearest each segment, so tracks
 * that cross the antimeridian snap correctly.
 */
export function nearestOnPath(points: LngLat[], target: LngLat, fromSegment = 0): PathSnap | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { index: 0, t: 0, point: points[0], km: haversineKm(points[0], target) };
  const kx = Math.cos(target[1] * RAD);
  const start = clamp(Math.floor(fromSegment), 0, points.length - 2);
  let best: PathSnap | null = null;
  for (let i = start; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const tx = target[0] + 360 * Math.round((a[0] - target[0]) / 360);
    const dx = (b[0] - a[0]) * kx;
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? clamp(((tx - a[0]) * kx * dx + (target[1] - a[1]) * dy) / len2, 0, 1) : 0;
    const point: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const km = haversineKm(point, target);
    if (!best || km < best.km) best = { index: i, t, point, km };
  }
  return best;
}
