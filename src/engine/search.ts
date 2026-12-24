import type { Place } from './types';

/** Compact dataset shape produced by scripts/build-cities.mjs. Rows are ordered by population. */
export interface CityData {
  countries: Record<string, string>;
  regions: string[];
  /** [name, countryCode, regionIndex, lat, lng, aliases?] with aliases separated by "|". */
  cities: Array<[string, string, number, number, number, string?]>;
}

interface IndexedPlace {
  place: Place;
  key: string;
  aliases: string[];
  rank: number;
}

export interface CityIndex {
  places: IndexedPlace[];
  byKey: Map<string, IndexedPlace[]>;
  countries: Record<string, string>;
}

export function normalizeName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildCityIndex(data: CityData): CityIndex {
  const byKey = new Map<string, IndexedPlace[]>();
  const places = data.cities.map(([name, countryCode, regionIndex, lat, lng, aliases], rank) => {
    const place: Place = { name, lat, lng, countryCode, country: data.countries[countryCode] ?? countryCode };
    const region = data.regions[regionIndex];
    if (region) place.region = region;
    const entry: IndexedPlace = {
      place,
      key: normalizeName(name),
      aliases: aliases ? aliases.split('|').map(normalizeName).filter(Boolean) : [],
      rank,
    };
    for (const key of [entry.key, ...entry.aliases]) {
      const list = byKey.get(key);
      if (list) list.push(entry);
      else byKey.set(key, [entry]);
    }
    return entry;
  });
  return { places, byKey, countries: data.countries };
}

function matchesQualifier(place: Place, qualifier: string): boolean {
  if (!qualifier) return true;
  const fields = [place.country, place.region, place.countryCode].filter(Boolean).map((f) => normalizeName(f!));
  return fields.some((f) => f === qualifier || f.startsWith(qualifier));
}

/**
 * Exact lookup by name or alias, used by the itinerary parser. Accepts "Paris, France" style
 * qualifiers and returns the most populous match.
 */
export function findPlace(index: CityIndex, text: string): Place | undefined {
  const parts = text.split(',').map((p) => normalizeName(p)).filter(Boolean);
  if (parts.length === 0) return undefined;
  const [name, ...rest] = parts;
  const candidates = index.byKey.get(name) ?? index.byKey.get(parts.join(' '));
  if (!candidates) return undefined;
  const qualifier = rest.join(' ');
  const hit = candidates.find((c) => matchesQualifier(c.place, qualifier)) ?? (qualifier ? undefined : candidates[0]);
  return hit ? { ...hit.place } : undefined;
}

/** Instant type-ahead search. Lower score is better; ties keep population order. */
export function searchPlaces(index: CityIndex, query: string, limit = 8): Place[] {
  const q = normalizeName(query);
  if (!q) return [];
  const scored: Array<{ entry: IndexedPlace; score: number }> = [];
  for (const entry of index.places) {
    let score = -1;
    if (entry.key === q) score = 0;
    else if (entry.aliases.includes(q)) score = 1;
    else if (entry.key.startsWith(q)) score = 2;
    else if (entry.aliases.some((a) => a.startsWith(q))) score = 3;
    else if (entry.key.includes(` ${q}`)) score = 4;
    else if (q.length >= 3 && (entry.key.includes(q) || entry.aliases.some((a) => a.includes(q)))) score = 5;
    if (score >= 0) scored.push({ entry, score });
  }
  scored.sort((a, b) => a.score - b.score || a.entry.rank - b.entry.rank);
  return scored.slice(0, limit).map((s) => ({ ...s.entry.place }));
}
