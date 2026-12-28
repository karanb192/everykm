import { boundsOf, cumulativeKm, greatCircleArc, haversineKm, nearestOnPath, simplifyPath, unionBounds, unwrapPath } from './geo';
import { paletteColor } from './palette';
import type { Bounds, LngLat, Project, Settings, Stop, TransportMode, Trip } from './types';

export interface CompiledLeg {
  from: Stop;
  to: Stop;
  mode: TransportMode;
  km: number;
  startKm: number;
  /** Indices into the trip's `points` where this leg starts and ends. */
  startIndex: number;
  endIndex: number;
}

export interface CompiledTrip {
  trip: Trip;
  /** Position among the animatable trips, 0-based. */
  index: number;
  title: string;
  routeLabel: string;
  color: string;
  points: LngLat[];
  /** Distance travelled at each point, in km along the true route. */
  cumKm: number[];
  km: number;
  legs: CompiledLeg[];
  /** For every stop, its index into `points` and its distance from the start. */
  stopIndex: number[];
  stopKm: number[];
  bounds: Bounds;
  /** Country codes this trip visits for the first time in the itinerary. */
  newCountries: string[];
  /** The same first visits, with how far into the trip each one happens. */
  countryEvents: Array<{ code: string; km: number }>;
}

export interface ItineraryStats {
  km: number;
  trips: number;
  places: number;
  countries: number;
  regions: number;
  countryCodes: string[];
}

export interface CompiledItinerary {
  trips: CompiledTrip[];
  totalKm: number;
  stats: ItineraryStats;
  bounds: Bounds | null;
  /** The stop most trips start from. */
  home: Stop | null;
}

const BOW_PATTERN = [1, -0.65, 0.8, -1, 0.5, -0.85, 0.7, -0.45];

function stopPoint(stop: Stop): LngLat {
  return [stop.lng, stop.lat];
}

export function placeKey(stop: { lat: number; lng: number }): string {
  return `${stop.lat.toFixed(2)},${(((stop.lng + 540) % 360) - 180).toFixed(2)}`;
}

export function legMode(trip: Trip, legIndex: number): TransportMode {
  return trip.stops[legIndex + 1]?.mode ?? trip.mode;
}

export function autoTitle(trip: Trip): string {
  const names = trip.stops.map((s) => s.name);
  if (names.length === 0) return 'New trip';
  if (names.length === 1) return names[0];
  const loop = names.length > 2 && placeKey(trip.stops[0]) === placeKey(trip.stops[names.length - 1]);
  const picks = loop ? names.slice(1, -1) : names.slice(1);
  const unique = [...new Set(picks)];
  if (unique.length <= 3) return unique.join(' + ');
  return `${unique.slice(0, 2).join(' + ')} + ${unique.length - 2} more`;
}

export function routeLabel(trip: Trip): string {
  const names = trip.stops.map((s) => s.name);
  if (names.length <= 4) return names.join(' → ');
  return `${names[0]} → ${names[1]} → … → ${names[names.length - 1]}`;
}

/**
 * Stretches of a trip that travel on the ground, as inclusive ranges of stop positions.
 * Flights split them: a road route is asked for, and drawn, one stretch at a time.
 */
export function roadRuns(trip: Trip): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  let start = -1;
  for (let leg = 0; leg < trip.stops.length - 1; leg++) {
    if (legMode(trip, leg) !== 'plane') {
      if (start < 0) start = leg;
    } else if (start >= 0) {
      runs.push({ from: start, to: leg });
      start = -1;
    }
  }
  if (start >= 0) runs.push({ from: start, to: trip.stops.length - 1 });
  return runs;
}

/** Which legs of a trip are flights, as text that changes when any leg changes side. */
export function flightPattern(trip: Trip): string {
  return trip.stops.slice(1).map((_, leg) => (legMode(trip, leg) === 'plane' ? 'f' : 'g')).join('');
}

/**
 * Joins the road lines of a trip's ground stretches into one track, and says where each stretch
 * after the first starts in it. Lines are thinned so the track fits `maxPoints`; every stretch
 * keeps both of its ends.
 */
export function joinRoadRuns(lines: LngLat[][], maxPoints: number): { track: LngLat[]; cuts: number[] } {
  const total = lines.reduce((sum, line) => sum + line.length, 0);
  const spare = maxPoints - 2 * lines.length;
  const inner = total - 2 * lines.length;
  const fitted =
    total <= maxPoints ? lines : lines.map((line) => simplifyPath(line, 0.2, 2 + Math.max(0, Math.floor((spare * (line.length - 2)) / Math.max(1, inner)))));
  const cuts: number[] = [];
  let at = 0;
  for (const line of fitted.slice(0, -1)) cuts.push((at += line.length));
  return { track: fitted.flat(), cuts };
}

/**
 * Whether a trip's track can be drawn for the trip as it now is. A recorded GPX line always can.
 * A road route has no line for a flight, so on a trip that flies it must say where each ground
 * stretch starts; without that, one stretch could be mistaken for another.
 */
export function routeFits(trip: Trip): boolean {
  if (!trip.track || trip.track.length < 2) return false;
  if (trip.trackSource !== 'roads') return true;
  const runs = roadRuns(trip);
  if (!flightPattern(trip).includes('f')) return trip.trackCuts === undefined;
  const cuts = trip.trackCuts;
  if (!cuts || runs.length === 0 || cuts.length !== runs.length - 1) return false;
  const edges = [0, ...cuts, trip.track.length];
  return edges.every((edge, i) => Number.isInteger(edge) && (i === 0 || edge - edges[i - 1] >= 2));
}

function bowOf(index: number, arc: number): number {
  return 0.2 * arc * BOW_PATTERN[index % BOW_PATTERN.length];
}

/** Lays stops onto a line they travel along. The first and last stop take its two ends. */
function layOnLine(line: LngLat[], stops: Stop[]): { points: LngLat[]; stopIndex: number[] } {
  const points = unwrapPath(line);
  const last = stops.length - 1;
  const stopIndex: number[] = [0];
  let from = 0;
  // Intermediate stops are projected onto the line in travel order and become vertices of it.
  // Snapping to the nearest existing vertex would misplace a stop that sits inside a long segment.
  for (let i = 1; i < last; i++) {
    const snap = nearestOnPath(points, stopPoint(stops[i]), from);
    let index = from;
    if (snap) {
      if (snap.t <= 1e-6) index = snap.index;
      else if (snap.t >= 1 - 1e-6) index = snap.index + 1;
      else {
        points.splice(snap.index + 1, 0, snap.point);
        index = snap.index + 1;
      }
    }
    index = clampIndex(index, stopIndex[i - 1], points.length - 1);
    stopIndex.push(index);
    from = Math.min(index, points.length - 2);
  }
  stopIndex.push(points.length - 1);
  return { points, stopIndex };
}

function compileTrack(trip: Trip, index: number, arc: number): Pick<CompiledTrip, 'points' | 'cumKm' | 'stopIndex'> {
  const track = trip.track!;
  const cuts = trip.trackCuts;
  if (!cuts) {
    const { points, stopIndex } = layOnLine(track, trip.stops);
    return { points, cumKm: cumulativeKm(points), stopIndex };
  }

  // A road route on a trip that flies: each ground stretch is laid on its own part of the track,
  // so a stop is never matched to another stretch, and the flights between them are arcs.
  const runs = roadRuns(trip);
  const edges = [0, ...cuts, track.length];
  const laid = runs.map((run, k) => layOnLine(track.slice(edges[k], edges[k + 1]), trip.stops.slice(run.from, run.to + 1)));
  const runOf = (stop: number) => runs.findIndex((run) => stop >= run.from && stop <= run.to);
  const place = (stop: number): LngLat => {
    const k = runOf(stop);
    return k < 0 ? stopPoint(trip.stops[stop]) : laid[k].points[laid[k].stopIndex[stop - runs[k].from]];
  };

  const points: LngLat[] = [place(0)];
  const cumKm: number[] = [0];
  const stopIndex: number[] = [0];
  const bow = bowOf(index, arc);
  let km = 0;
  for (let leg = 0; leg < trip.stops.length - 1; leg++) {
    const tail = points[points.length - 1];
    if (legMode(trip, leg) === 'plane') {
      const target = place(leg + 1);
      const legKm = haversineKm(tail, target);
      const arcPoints = greatCircleArc(tail, target, { bow });
      const n = arcPoints.length - 1;
      for (let j = 1; j <= n; j++) {
        points.push(arcPoints[j]);
        cumKm.push(km + (legKm * j) / n);
      }
      km += legKm;
    } else {
      const k = runOf(leg);
      const line = laid[k].points;
      const start = laid[k].stopIndex[leg - runs[k].from];
      const end = laid[k].stopIndex[leg + 1 - runs[k].from];
      // The arc before this stretch may have ended on another copy of the world.
      const shift = 360 * Math.round((tail[0] - line[start][0]) / 360);
      for (let j = start + 1; j <= end; j++) {
        const point: LngLat = [line[j][0] + shift, line[j][1]];
        km += haversineKm(points[points.length - 1], point);
        points.push(point);
        cumKm.push(km);
      }
    }
    stopIndex.push(points.length - 1);
  }
  return { points, cumKm, stopIndex };
}

const clampIndex = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function compileArcs(trip: Trip, index: number, arc: number): Pick<CompiledTrip, 'points' | 'cumKm' | 'stopIndex'> {
  const points: LngLat[] = [];
  const cumKm: number[] = [];
  const stopIndex: number[] = [0];
  const bow = bowOf(index, arc);
  let startKm = 0;
  let anchorLng = trip.stops[0].lng;
  for (let i = 0; i < trip.stops.length - 1; i++) {
    const a: LngLat = [anchorLng, trip.stops[i].lat];
    const b = stopPoint(trip.stops[i + 1]);
    const km = haversineKm(a, b);
    const arcPoints = greatCircleArc(a, b, { bow });
    const n = arcPoints.length - 1;
    for (let j = i === 0 ? 0 : 1; j <= n; j++) {
      points.push(arcPoints[j]);
      cumKm.push(startKm + (km * j) / n);
    }
    startKm += km;
    anchorLng = arcPoints[n][0];
    stopIndex.push(points.length - 1);
  }
  return { points, cumKm, stopIndex };
}

function compileTrip(trip: Trip, index: number, settings: Settings): CompiledTrip {
  const { points, cumKm, stopIndex } = routeFits(trip) ? compileTrack(trip, index, settings.arc) : compileArcs(trip, index, settings.arc);
  const stopKm = stopIndex.map((i) => cumKm[i]);
  const legs: CompiledLeg[] = [];
  for (let i = 0; i < trip.stops.length - 1; i++) {
    legs.push({
      from: trip.stops[i],
      to: trip.stops[i + 1],
      mode: legMode(trip, i),
      km: stopKm[i + 1] - stopKm[i],
      startKm: stopKm[i],
      startIndex: stopIndex[i],
      endIndex: stopIndex[i + 1],
    });
  }
  return {
    trip,
    index,
    title: trip.title?.trim() || autoTitle(trip),
    routeLabel: routeLabel(trip),
    color: trip.color ?? paletteColor(settings.palette, index),
    points,
    cumKm,
    km: cumKm[cumKm.length - 1] ?? 0,
    legs,
    stopIndex,
    stopKm,
    bounds: boundsOf(points)!,
    newCountries: [],
    countryEvents: [],
  };
}

/** Resolves a project into drawable, measurable geometry. Trips with fewer than two stops are skipped. */
export function compileItinerary(project: Project): CompiledItinerary {
  const drawable = project.trips.filter((t) => t.stops.length >= 2);
  const trips = drawable.map((t, i) => compileTrip(t, i, project.settings));

  const seenCountries = new Set<string>();
  const places = new Set<string>();
  const regions = new Set<string>();
  const homeCounts = new Map<string, { stop: Stop; count: number }>();
  let bounds: Bounds | null = null;
  let totalKm = 0;
  for (const compiled of trips) {
    if (bounds) {
      // Each trip is unwrapped on its own, so two trips either side of the antimeridian can end
      // up a whole turn apart. Bring every trip into the same copy of the world as the rest.
      const turns = Math.round(((bounds.west + bounds.east) / 2 - (compiled.bounds.west + compiled.bounds.east) / 2) / 360);
      if (turns !== 0) {
        const shift = 360 * turns;
        compiled.points = compiled.points.map((p): LngLat => [p[0] + shift, p[1]]);
        compiled.bounds = { ...compiled.bounds, west: compiled.bounds.west + shift, east: compiled.bounds.east + shift };
      }
    }
    compiled.trip.stops.forEach((stop, k) => {
      places.add(placeKey(stop));
      if (stop.countryCode) {
        if (!seenCountries.has(stop.countryCode)) {
          seenCountries.add(stop.countryCode);
          compiled.newCountries.push(stop.countryCode);
          compiled.countryEvents.push({ code: stop.countryCode, km: compiled.stopKm[k] });
        }
        if (stop.region) regions.add(`${stop.countryCode}:${stop.region.toLowerCase()}`);
      }
    });
    const first = compiled.trip.stops[0];
    const key = placeKey(first);
    const entry = homeCounts.get(key) ?? { stop: first, count: 0 };
    entry.count += 1;
    homeCounts.set(key, entry);
    bounds = unionBounds(bounds, compiled.bounds);
    totalKm += compiled.km;
  }
  let home: Stop | null = null;
  let best = 0;
  for (const { stop, count } of homeCounts.values()) {
    if (count > best) {
      best = count;
      home = stop;
    }
  }
  return {
    trips,
    totalKm,
    bounds,
    home,
    stats: {
      km: totalKm,
      trips: trips.length,
      places: places.size,
      countries: seenCountries.size,
      regions: regions.size,
      countryCodes: [...seenCountries],
    },
  };
}

export interface PathPosition {
  point: LngLat;
  /** Index of the path segment the position lies on, and how far along it (0..1). */
  index: number;
  frac: number;
}

/** Position `km` along a compiled trip, clamped to its ends. */
export function positionAtKm(trip: Pick<CompiledTrip, 'points' | 'cumKm'>, km: number): PathPosition {
  const { points, cumKm } = trip;
  const last = points.length - 1;
  if (last <= 0) return { point: points[0] ?? [0, 0], index: 0, frac: 0 };
  if (km <= 0) return { point: points[0], index: 0, frac: 0 };
  if (km >= cumKm[last]) return { point: points[last], index: last - 1, frac: 1 };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cumKm[mid] <= km) lo = mid;
    else hi = mid;
  }
  const span = cumKm[hi] - cumKm[lo];
  const frac = span > 0 ? (km - cumKm[lo]) / span : 0;
  const a = points[lo];
  const b = points[hi];
  return { point: [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac], index: lo, frac };
}

/** Km of a trip from its stops and track alone, used by the editor before compilation. */
export function tripKm(trip: Trip): number {
  if (routeFits(trip)) return (trip.trackCuts ? compileTrack(trip, 0, 0).cumKm : cumulativeKm(trip.track!)).pop() ?? 0;
  let total = 0;
  for (let i = 1; i < trip.stops.length; i++) total += haversineKm(stopPoint(trip.stops[i - 1]), stopPoint(trip.stops[i]));
  return total;
}
