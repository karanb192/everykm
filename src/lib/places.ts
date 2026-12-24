import data from '../data/cities.json';
import { buildCityIndex, findPlace, searchPlaces, type CityData, type Place } from '../engine';

export const cityIndex = buildCityIndex(data as unknown as CityData);

export function countryName(code?: string): string | undefined {
  if (!code) return undefined;
  return cityIndex.countries[code.toUpperCase()] ?? code.toUpperCase();
}

export function resolvePlace(name: string): Place | undefined {
  return findPlace(cityIndex, name);
}

export function searchLocal(query: string, limit = 8): Place[] {
  return searchPlaces(cityIndex, query, limit);
}
