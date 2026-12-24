import { describe, expect, it } from 'vitest';
import cities from '../src/data/cities.json';
import { buildCityIndex, findPlace, formatClock, formatDistance, groupThousands, normalizeName, searchPlaces, type CityData } from '../src/engine';

const index = buildCityIndex(cities as unknown as CityData);

describe('bundled city dataset', () => {
  it('ships well over 250 world and Indian places with valid coordinates', () => {
    expect(index.places.length).toBeGreaterThan(1000);
    expect(index.places.filter((p) => p.place.countryCode === 'IN').length).toBeGreaterThan(300);
    expect(new Set(index.places.map((p) => p.place.countryCode)).size).toBeGreaterThan(150);
    for (const { place } of index.places) {
      expect(Math.abs(place.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(place.lng)).toBeLessThanOrEqual(180);
      expect(place.countryCode).toMatch(/^[A-Z]{2}$/);
      expect(place.name.length).toBeGreaterThan(0);
      expect(place.country).toBeTruthy();
    }
  });

  it('knows the travel hubs the presets and examples rely on', () => {
    for (const name of ['Delhi', 'Varanasi', 'Mumbai', 'Kasol', 'Kathmandu', 'Nagaland', 'Goa', 'Manali', 'Leh', 'Spiti', 'Zanskar', 'Paris', 'Tokyo', 'New York', 'Bali', 'Santorini']) {
      expect(findPlace(index, name), name).toBeDefined();
    }
    const manali = findPlace(index, 'Manali')!;
    expect(manali.region).toBe('Himachal Pradesh');
    expect(manali.lat).toBeGreaterThan(32);
  });
});

describe('findPlace', () => {
  it('matches names, aliases and diacritics case-insensitively', () => {
    expect(findPlace(index, 'bombay')?.name).toBe('Mumbai');
    expect(findPlace(index, 'BENGALURU')?.name).toBe('Bengaluru');
    expect(findPlace(index, 'Bangalore')?.name).toBe('Bengaluru');
    expect(findPlace(index, 'Zürich')?.name).toBe('Zurich');
    expect(findPlace(index, 'nagaland')?.name).toBe('Kohima');
  });

  it('uses a country or region qualifier to disambiguate', () => {
    expect(findPlace(index, 'Paris, France')?.countryCode).toBe('FR');
    expect(findPlace(index, 'Hyderabad, Pakistan')?.countryCode).toBe('PK');
    expect(findPlace(index, 'Hyderabad')?.countryCode).toBe('IN');
    expect(findPlace(index, 'Delhi, Atlantis')).toBeUndefined();
  });

  it('returns undefined for unknown places and empty input', () => {
    expect(findPlace(index, 'Xyzzyville')).toBeUndefined();
    expect(findPlace(index, '')).toBeUndefined();
    expect(findPlace(index, ' , ')).toBeUndefined();
  });

  it('returns copies so callers cannot corrupt the index', () => {
    const a = findPlace(index, 'Delhi')!;
    a.name = 'Changed';
    expect(findPlace(index, 'Delhi')!.name).toBe('Delhi');
  });
});

describe('searchPlaces', () => {
  it('ranks exact matches first, then prefixes by population', () => {
    expect(searchPlaces(index, 'goa')[0].name).toBe('Goa');
    expect(searchPlaces(index, 'vara')[0].name).toBe('Varanasi');
    expect(searchPlaces(index, 'del')[0].name).toBe('Delhi');
    expect(searchPlaces(index, 'mum')[0].name).toBe('Mumbai');
  });

  it('finds places through aliases and inner words', () => {
    expect(searchPlaces(index, 'banaras')[0].name).toBe('Varanasi');
    expect(searchPlaces(index, 'york').some((p) => p.name === 'New York City')).toBe(true);
    expect(searchPlaces(index, 'spiti')[0].name).toBe('Kaza');
  });

  it('honours the limit and returns nothing for blank or unmatched queries', () => {
    expect(searchPlaces(index, 'a', 5)).toHaveLength(5);
    expect(searchPlaces(index, '   ')).toEqual([]);
    expect(searchPlaces(index, 'qqqqqq')).toEqual([]);
  });

  it('normalises names', () => {
    expect(normalizeName('  São  Paulo!! ')).toBe('sao paulo');
    expect(normalizeName('McLeod-Ganj')).toBe('mcleod ganj');
  });
});

describe('format', () => {
  it('groups thousands and converts units', () => {
    expect(groupThousands(0)).toBe('0');
    expect(groupThousands(999.4)).toBe('999');
    expect(groupThousands(12132.4)).toBe('12,132');
    expect(groupThousands(1234567, ' ')).toBe('1 234 567');
    expect(groupThousands(-1500)).toBe('-1,500');
    expect(formatDistance(1609.344, 'mi')).toBe('1,000');
    expect(formatDistance(18886)).toBe('18,886');
  });

  it('formats a clock', () => {
    expect(formatClock(0)).toBe('0:00.0');
    expect(formatClock(75.36)).toBe('1:15.3');
    expect(formatClock(-4)).toBe('0:00.0');
  });
});
