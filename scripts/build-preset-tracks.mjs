// Bakes real road geometry for the Dark Terrain preset into src/presets/terrain-tracks.json.
// Routes come from the public OSRM demo server (data © OpenStreetMap contributors, ODbL).
// Usage: node scripts/build-preset-tracks.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cities = JSON.parse(readFileSync(join(root, 'src/data/cities.json'), 'utf8')).cities;
const trips = JSON.parse(readFileSync(join(root, 'src/presets/terrain-trips.json'), 'utf8'));
const TOLERANCE_KM = 0.3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decode(text) {
  const points = [];
  let index = 0, lat = 0, lng = 0;
  const read = () => {
    let result = 0, shift = 0, byte;
    do { byte = text.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) { lat += read(); lng += read(); points.push([lng / 1e5, lat / 1e5]); }
  return points;
}

function encode(points) {
  let out = '', pLat = 0, pLng = 0;
  const write = (value) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>>= 5; }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of points) {
    const a = Math.round(lat * 1e5), b = Math.round(lng * 1e5);
    write(a - pLat); write(b - pLng); pLat = a; pLng = b;
  }
  return out;
}

function simplify(points, toleranceKm) {
  const meanLat = points.reduce((s, p) => s + p[1], 0) / points.length;
  const kx = 111.32 * Math.cos((meanLat * Math.PI) / 180), ky = 110.574;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = points[a][0] * kx, ay = points[a][1] * ky;
    const dx = points[b][0] * kx - ax, dy = points[b][1] * ky - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1, worstD = toleranceKm * toleranceKm;
    for (let i = a + 1; i < b; i++) {
      let px = points[i][0] * kx - ax, py = points[i][1] * ky - ay;
      if (len2 > 0) { const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2)); px -= t * dx; py -= t * dy; }
      const d = px * px + py * py;
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst >= 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

const place = (name) => {
  const row = cities.find((c) => c[0] === name);
  if (!row) throw new Error(`unknown place ${name}`);
  return [row[4], row[3]];
};

const out = {};
for (const trip of trips) {
  if (trip.track === false) continue;
  const line = [];
  for (let i = 0; i < trip.stops.length - 1; i++) {
    const [a, b] = [place(trip.stops[i]), place(trip.stops[i + 1])];
    const url = `https://router.project-osrm.org/route/v1/driving/${a.join(',')};${b.join(',')}?overview=full&geometries=polyline`;
    const res = await fetch(url, { headers: { 'User-Agent': 'jetlagged-goose-preset-builder' } });
    const json = await res.json();
    if (json.code !== 'Ok') throw new Error(`${trip.id} leg ${i}: ${json.code} ${json.message ?? ''}`);
    const leg = simplify(decode(json.routes[0].geometry), TOLERANCE_KM);
    console.log(`${trip.id} ${trip.stops[i]} -> ${trip.stops[i + 1]}: ${(json.routes[0].distance / 1000).toFixed(0)} km, ${leg.length} pts`);
    line.push(...(i === 0 ? leg : leg.slice(1)));
    await sleep(1100);
  }
  out[trip.id] = encode(line);
}
writeFileSync(join(root, 'src/presets/terrain-tracks.json'), JSON.stringify(out));
console.log('wrote', Object.keys(out).length, 'tracks,', JSON.stringify(out).length, 'bytes');
