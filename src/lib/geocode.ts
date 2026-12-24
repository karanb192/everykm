import { simplifyPath, type LngLat, type Place } from '../engine';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';
/** Nominatim's usage policy allows at most one request per second. */
const MIN_GAP_MS = 1100;

let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;

function throttled<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastCall + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCall = Date.now();
    return task();
  });
  queue = run.catch(() => undefined);
  return run;
}

interface NominatimResult {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  address?: Record<string, string>;
}

/** OpenStreetMap search for places the bundled dataset does not know. */
export function geocode(query: string, limit = 5, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim();
  if (!q) return Promise.resolve([]);
  return throttled(async () => {
    if (signal?.aborted) return [];
    const url = `${NOMINATIM}?format=jsonv2&addressdetails=1&accept-language=en&limit=${limit}&q=${encodeURIComponent(q)}`;
    const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Place search failed (${response.status})`);
    const rows = (await response.json()) as NominatimResult[];
    return rows
      .map((row): Place | null => {
        const lat = Number(row.lat);
        const lng = Number(row.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const address = row.address ?? {};
        const place: Place = { name: row.name || row.display_name.split(',')[0].trim(), lat, lng };
        if (address.country_code) place.countryCode = address.country_code.toUpperCase();
        if (address.country) place.country = address.country;
        const region = address.state ?? address.region ?? address.state_district ?? address.county;
        if (region) place.region = region;
        return place;
      })
      .filter((p): p is Place => p !== null);
  });
}

export async function geocodeOne(query: string, signal?: AbortSignal): Promise<Place | undefined> {
  try {
    return (await geocode(query, 1, signal))[0];
  } catch {
    return undefined;
  }
}

/** Road geometry through the given stops from the public OSRM demo server. */
export async function snapToRoads(stops: LngLat[], signal?: AbortSignal): Promise<LngLat[]> {
  if (stops.length < 2) throw new Error('A route needs at least two stops.');
  const coords = stops.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';');
  const response = await fetch(`${OSRM}/${coords}?overview=full&geometries=geojson`, { signal });
  if (!response.ok) throw new Error(`Routing failed (${response.status})`);
  const json = (await response.json()) as { code: string; routes?: Array<{ geometry: { coordinates: LngLat[] } }> };
  const line = json.routes?.[0]?.geometry.coordinates;
  if (json.code !== 'Ok' || !line || line.length < 2) throw new Error('No road route found between these stops.');
  return simplifyPath(line, 0.2, 500);
}
