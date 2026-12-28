import { simplifyPath, type LngLat, type Place } from '../engine';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';
/** Nominatim's usage policy allows at most one request per second. The routing demo server is shared too. */
const MIN_GAP_MS = 1100;
/** Both servers are free and shared, so an answer can simply never come. */
const TIMEOUT_MS = 12_000;
const CACHE_LIMIT = 200;

/** One queue per server: each waits its own gap, and a slow search does not hold up routing. */
function throttle(): <T>(task: () => Promise<T>) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve();
  let lastCall = 0;
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(async () => {
      const wait = lastCall + MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastCall = Date.now();
      return task();
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

const searchQueue = throttle();
const routeQueue = throttle();

/** A server that is busy or over its limit says so with these. */
const isBusy = (status: number): boolean => status === 429 || status >= 500;

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Fetches JSON with a deadline. The caller's signal still cancels it, and a cancel is passed on
 * as it is; only the deadline and the server's own refusals get a message meant for the user.
 */
async function fetchJson(url: string, what: string, signal?: AbortSignal): Promise<unknown> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), TIMEOUT_MS);
  const cancel = () => deadline.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const response = await fetch(url, { signal: deadline.signal, headers: { Accept: 'application/json' } });
    if (isBusy(response.status)) throw new HttpError(`The free ${what} server is busy right now. Try again in a minute.`, response.status);
    if (!response.ok) throw new HttpError(`${what[0].toUpperCase()}${what.slice(1)} failed (${response.status}).`, response.status);
    return await response.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    if (deadline.signal.aborted) throw new Error(`The free ${what} server did not answer. Try again in a minute.`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

interface NominatimResult {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  address?: Record<string, string>;
}

/** Answers already fetched in this visit, so asking again costs the shared server nothing. */
const found = new Map<string, Place[]>();

function remember(key: string, places: Place[]): void {
  if (found.size >= CACHE_LIMIT) found.delete(found.keys().next().value!);
  found.set(key, places);
}

/** OpenStreetMap search for places the bundled dataset does not know. */
export function geocode(query: string, limit = 5, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim();
  if (!q) return Promise.resolve([]);
  const key = `${limit}|${q.toLowerCase()}`;
  const known = found.get(key);
  if (known) return Promise.resolve(known.map((place) => ({ ...place })));
  return searchQueue(async () => {
    if (signal?.aborted) return [];
    // Two requests for the same place can queue up before the first one answers.
    const answered = found.get(key);
    if (answered) return answered.map((place) => ({ ...place }));
    const url = `${NOMINATIM}?format=jsonv2&addressdetails=1&accept-language=en&limit=${limit}&q=${encodeURIComponent(q)}`;
    const rows = (await fetchJson(url, 'place search', signal)) as NominatimResult[];
    const places = (Array.isArray(rows) ? rows : [])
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
    remember(key, places);
    return places.map((place) => ({ ...place }));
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
export function snapToRoads(stops: LngLat[], signal?: AbortSignal): Promise<LngLat[]> {
  if (stops.length < 2) return Promise.reject(new Error('A route needs at least two stops.'));
  const coords = stops.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';');
  return routeQueue(async () => {
    const json = (await fetchJson(`${OSRM}/${coords}?overview=full&geometries=geojson`, 'road routing', signal).catch((error) => {
      // The routing server answers 400 when it has no road between the stops.
      if (error instanceof HttpError && error.status === 400) return {};
      throw error;
    })) as {
      code?: string;
      routes?: Array<{ geometry: { coordinates: LngLat[] } }>;
    };
    const line = json.routes?.[0]?.geometry.coordinates;
    if (json.code !== 'Ok' || !line || line.length < 2) throw new Error('No road route found between these stops.');
    return simplifyPath(line, 0.2, 500);
  });
}
