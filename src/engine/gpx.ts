import { haversineKm, nearestOnPath, pathLengthKm, simplifyPath, unwrapPath, wrapLng } from './geo';
import { compileItinerary } from './itinerary';
import { guessMode } from './modes';
import { createStop, uid } from './project';
import type { LngLat, Place, Project, Trip } from './types';

export interface GpxTrack {
  name?: string;
  points: LngLat[];
  /** Point count before simplification. */
  rawCount: number;
}

export interface GpxWaypoint {
  name?: string;
  lng: number;
  lat: number;
}

export interface GpxData {
  name?: string;
  tracks: GpxTrack[];
  waypoints: GpxWaypoint[];
}

export interface GpxOptions {
  /** Simplification tolerance in km. Default 0.05 (50 m). */
  toleranceKm?: number;
  /** Upper bound on points kept per track. Default 600. */
  maxPoints?: number;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .trim();
}

function attr(tag: string, name: string): number {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])([^"']*)\\1`, 'i'));
  // Number('') is 0, which would quietly place a broken point on the equator.
  return m && m[2].trim() !== '' ? Number(m[2]) : NaN;
}

function childText(block: string, tag: string): string | undefined {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  const text = m ? decodeText(m[1]) : '';
  return text || undefined;
}

function pointsIn(block: string, tag: string): LngLat[] {
  const points: LngLat[] = [];
  const re = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const lat = attr(m[1], 'lat');
    const lng = attr(m[1], 'lon');
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) points.push([lng, lat]);
  }
  return points;
}

function blocks(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[0]);
  return out;
}

/** Dependency-free GPX reader: tracks, routes and waypoints. Tracks are simplified on the way in. */
export function parseGpx(xml: string, options: GpxOptions = {}): GpxData {
  const toleranceKm = options.toleranceKm ?? 0.05;
  const maxPoints = options.maxPoints ?? 600;
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '');
  const data: GpxData = { tracks: [], waypoints: [] };
  const metadata = clean.match(/<metadata\b[^>]*>([\s\S]*?)<\/metadata>/i);
  if (metadata) data.name = childText(metadata[1], 'name');

  const addTrack = (block: string, pointTag: string) => {
    // Unwrapped first, so a track crossing the antimeridian is simplified as one continuous line.
    const raw = unwrapPath(pointsIn(block, pointTag));
    if (raw.length < 2) return;
    const header = block.split(new RegExp(`<(?:trkseg|${pointTag})\\b`, 'i'))[0];
    const points = simplifyPath(raw, toleranceKm, maxPoints);
    const track: GpxTrack = { points, rawCount: raw.length };
    const name = childText(header, 'name');
    if (name) track.name = name;
    data.tracks.push(track);
  };
  for (const block of blocks(clean, 'trk')) addTrack(block, 'trkpt');
  for (const block of blocks(clean, 'rte')) addTrack(block, 'rtept');

  for (const block of blocks(clean, 'wpt')) {
    const open = block.match(/<wpt\b([^>]*)>/i);
    if (!open) continue;
    const lat = attr(open[1], 'lat');
    const lng = attr(open[1], 'lon');
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const waypoint: GpxWaypoint = { lat, lng };
    const name = childText(block, 'name');
    if (name) waypoint.name = name;
    data.waypoints.push(waypoint);
  }
  return data;
}

const WAYPOINT_SNAP_KM = 2;

/**
 * Turns GPX data into trips. Each track becomes a trip that follows the recorded line; named
 * waypoints close to it become its stops. A file with only waypoints becomes one trip.
 */
export function tripsFromGpx(data: GpxData): Trip[] {
  const trips: Trip[] = [];
  for (const [i, track] of data.tracks.entries()) {
    const first = track.points[0];
    const last = track.points[track.points.length - 1];
    const along: Array<{ index: number; t: number; point: LngLat; place: Place }> = [];
    let startName: string | undefined;
    let endName: string | undefined;
    for (const w of data.waypoints) {
      if (!w.name) continue;
      const target: LngLat = [w.lng, w.lat];
      const snap = nearestOnPath(track.points, target);
      if (!snap || snap.km > WAYPOINT_SNAP_KM) continue;
      if (haversineKm(first, snap.point) < 0.05) startName = startName ?? w.name;
      else if (haversineKm(last, snap.point) < 0.05) endName = endName ?? w.name;
      else along.push({ index: snap.index, t: snap.t, point: snap.point, place: { name: w.name, lat: snap.point[1], lng: wrapLng(snap.point[0]) } });
    }
    along.sort((a, b) => a.index - b.index || a.t - b.t);
    // Stops become real vertices of the track so the traveller passes exactly through them.
    const points: LngLat[] = [];
    let next = 0;
    for (let k = 0; k < track.points.length; k++) {
      points.push(track.points[k]);
      while (next < along.length && along[next].index === k) points.push(along[next++].point);
    }
    const places: Place[] = [
      { name: startName ?? 'Start', lat: first[1], lng: wrapLng(first[0]) },
      ...along.map((a) => a.place),
      { name: endName ?? 'Finish', lat: last[1], lng: wrapLng(last[0]) },
    ];
    const km = pathLengthKm(points);
    trips.push({
      id: uid('t'),
      title: track.name ?? data.name ?? `Track ${i + 1}`,
      mode: km < 60 ? 'walk' : guessMode(km),
      stops: places.map((p) => createStop(p)),
      track: points.map((p) => [p[0], p[1]]),
      trackSource: 'gpx',
    });
  }
  if (trips.length === 0 && data.waypoints.length >= 2) {
    const places = data.waypoints.map((w, i) => ({ name: w.name ?? `Stop ${i + 1}`, lat: w.lat, lng: w.lng }));
    let longest = 0;
    for (let i = 1; i < places.length; i++) {
      longest = Math.max(longest, haversineKm([places[i - 1].lng, places[i - 1].lat], [places[i].lng, places[i].lat]));
    }
    const trip: Trip = { id: uid('t'), mode: guessMode(longest), stops: places.map((p) => createStop(p)) };
    if (data.name) trip.title = data.name;
    trips.push(trip);
  }
  return trips;
}

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const coord = (n: number): string => n.toFixed(6).replace(/\.?0+$/, '');

/** GPX 1.1 export: one waypoint per distinct stop and one track per trip, following the drawn route. */
export function toGpx(project: Project): string {
  const itinerary = compileItinerary(project);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Jetlagged Goose" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escapeXml(project.name)}</name></metadata>`,
  ];
  const seen = new Set<string>();
  for (const trip of project.trips) {
    for (const stop of trip.stops) {
      const key = `${stop.name}|${stop.lat.toFixed(4)}|${stop.lng.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`  <wpt lat="${coord(stop.lat)}" lon="${coord(wrapLng(stop.lng))}"><name>${escapeXml(stop.name)}</name></wpt>`);
    }
  }
  for (const trip of itinerary.trips) {
    lines.push('  <trk>', `    <name>${escapeXml(trip.title)}</name>`, `    <type>${trip.trip.mode}</type>`, '    <trkseg>');
    for (const [lng, lat] of trip.points) lines.push(`      <trkpt lat="${coord(lat)}" lon="${coord(wrapLng(lng))}"/>`);
    lines.push('    </trkseg>', '  </trk>');
  }
  lines.push('</gpx>', '');
  return lines.join('\n');
}
