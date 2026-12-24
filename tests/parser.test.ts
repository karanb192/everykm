import { describe, expect, it } from 'vitest';
import { guessMode, parseItinerary, parseMode, tripsFromParsed } from '../src/engine';
import { P, resolver } from './fixtures';

const names = (text: string) => parseItinerary(text, resolver).trips.map((t) => t.stops.map((s) => s.name));

describe('parseItinerary, single line', () => {
  it('splits comma-separated trips and reads modes in brackets', () => {
    const result = parseItinerary('Delhi -> Varanasi (train), Delhi -> Mumbai (flight), Delhi -> Agra (car)', resolver);
    expect(result.trips).toHaveLength(3);
    expect(result.trips.map((t) => t.mode)).toEqual(['train', 'plane', 'car']);
    expect(result.trips[0].stops.map((s) => s.name)).toEqual(['Delhi', 'Varanasi']);
    expect(result.trips[1].stops[1].place?.lat).toBe(P.mumbai.lat);
    expect(result.unresolved).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('accepts many arrow styles', () => {
    for (const arrow of ['->', '-->', '=>', '→', '➔', '>', ' to ', ' - ', ' then ']) {
      expect(names(`Delhi${arrow}Agra${arrow}Jaipur`)).toEqual([['Delhi', 'Agra', 'Jaipur']]);
    }
  });

  it('keeps commas that belong to a place name', () => {
    const result = parseItinerary('Delhi -> London, United Kingdom', resolver);
    expect(result.trips).toHaveLength(1);
    expect(result.trips[0].stops[1].name).toBe('London, United Kingdom');
    expect(result.trips[0].stops[1].place?.name).toBe('London');
  });

  it('keeps a country qualifier in the middle of a route', () => {
    const result = parseItinerary('London -> Paris, France -> Rome', resolver);
    expect(result.trips).toHaveLength(1);
    expect(result.trips[0].stops.map((s) => s.place?.name)).toEqual(['London', 'Paris', 'Rome']);
    expect(result.unresolved).toEqual([]);
  });

  it('still splits trips when the text after a comma is a real departure point', () => {
    expect(names('London -> Paris, Paris -> Rome (train), Rome -> London')).toEqual([
      ['London', 'Paris'],
      ['Paris', 'Rome'],
      ['Rome', 'London'],
    ]);
    expect(parseItinerary('London -> Paris, France -> Rome').trips).toHaveLength(2);
  });

  it('accepts en and em dashes as arrows', () => {
    expect(names('Delhi \u2013 Agra \u2014 Jaipur')).toEqual([['Delhi', 'Agra', 'Jaipur']]);
  });

  it('splits on semicolons and pipes too', () => {
    expect(names('Delhi -> Agra; Delhi -> Jaipur | Delhi -> Mumbai')).toHaveLength(3);
  });

  it('tidies capitalisation', () => {
    expect(names('delhi -> NEW YORK')).toEqual([['Delhi', 'New York']]);
  });
});

describe('parseItinerary, multi-line', () => {
  it('reads one trip per line with bullets, numbering and titles', () => {
    const result = parseItinerary(
      `1. Golden Triangle: Delhi -> Agra -> Jaipur -> Delhi (car)
       - Delhi → Mumbai ✈️
       * Trip 3: Delhi -> Kathmandu by flight

       • Delhi -> Varanasi [overnight train]`,
      resolver,
    );
    expect(result.trips).toHaveLength(4);
    expect(result.trips[0].title).toBe('Golden Triangle');
    expect(result.trips[0].stops).toHaveLength(4);
    expect(result.trips[0].mode).toBe('car');
    expect(result.trips[1].mode).toBe('plane');
    expect(result.trips[2].title).toBeUndefined();
    expect(result.trips[2].mode).toBe('plane');
    expect(result.trips[2].stops[1].name).toBe('Kathmandu');
    expect(result.trips[3].mode).toBe('train');
  });

  it('expands single destinations from a home line', () => {
    const result = parseItinerary('Home: Delhi\nVaranasi (train)\nMumbai (flight), Agra\nWeekend: Jaipur', resolver);
    expect(result.trips.map((t) => t.stops.map((s) => s.name))).toEqual([
      ['Delhi', 'Varanasi'],
      ['Delhi', 'Mumbai'],
      ['Delhi', 'Agra'],
      ['Delhi', 'Jaipur'],
    ]);
    expect(result.trips.map((t) => t.mode)).toEqual(['train', 'plane', undefined, undefined]);
    expect(result.trips[3].title).toBe('Weekend');
  });

  it('warns about lines with a single place and no home', () => {
    const result = parseItinerary('Delhi\nDelhi -> Agra', resolver);
    expect(result.trips).toHaveLength(1);
    expect(result.warnings).toHaveLength(1);
  });

  it('returns nothing for empty input', () => {
    expect(parseItinerary('', resolver)).toEqual({ trips: [], unresolved: [], warnings: [] });
    expect(parseItinerary('  \n \n', resolver).trips).toEqual([]);
  });
});

describe('transport modes', () => {
  it('keeps per-leg modes when a trip mixes them', () => {
    const [t] = parseItinerary('Delhi -> Agra (train) -> Jaipur (bus) -> Mumbai (flight)', resolver).trips;
    expect(t.mode).toBe('train');
    expect(t.stops.map((s) => s.mode)).toEqual([undefined, 'train', 'bus', 'plane']);
  });

  it('applies a single trailing mode to the whole trip', () => {
    const [t] = parseItinerary('Delhi -> Agra -> Jaipur (bike)', resolver).trips;
    expect(t.mode).toBe('motorcycle');
    expect(t.stops.every((s) => s.mode === undefined)).toBe(true);
  });

  it('understands synonyms, emoji and phrases', () => {
    expect(parseMode('Flight')).toBe('plane');
    expect(parseMode('by train')).toBe('train');
    expect(parseMode('road trip')).toBe('car');
    expect(parseMode('Royal Enfield bullet')).toBe('motorcycle');
    expect(parseMode('Volvo bus')).toBe('bus');
    expect(parseMode('ferry')).toBe('ship');
    expect(parseMode('trek')).toBe('walk');
    expect(parseMode('🚢')).toBe('ship');
    expect(parseMode('✈️')).toBe('plane');
    expect(parseMode('Himachal')).toBeUndefined();
    expect(parseMode('')).toBeUndefined();
  });

  it('treats a non-mode bracket as a geocoding hint, not a mode', () => {
    const [t] = parseItinerary('Delhi -> Bir (Himachal)', resolver).trips;
    expect(t.mode).toBeUndefined();
    expect(t.stops[1].name).toBe('Bir');
    expect(t.stops[1].query).toBe('Bir, Himachal');
  });

  it('guesses a mode from distance', () => {
    expect(guessMode(1200)).toBe('plane');
    expect(guessMode(240)).toBe('car');
    expect(guessMode(3)).toBe('walk');
  });
});

describe('unknown cities', () => {
  it('lists each unresolved place once and still parses the trip', () => {
    const result = parseItinerary('Delhi -> Atlantis (ship), Atlantis -> El Dorado', resolver);
    expect(result.trips).toHaveLength(2);
    expect(result.unresolved).toEqual(['Atlantis', 'El Dorado']);
    expect(result.trips[0].stops[1].place).toBeUndefined();
  });

  it('works without a resolver', () => {
    const result = parseItinerary('Delhi -> Agra');
    expect(result.unresolved).toEqual(['Delhi', 'Agra']);
  });
});

describe('tripsFromParsed', () => {
  it('builds trips with ids, coordinates and guessed modes', () => {
    const trips = tripsFromParsed(parseItinerary('Delhi -> Mumbai\nDelhi -> Agra\nTaj: Delhi -> Agra (train)', resolver));
    expect(trips).toHaveLength(3);
    expect(trips[0].mode).toBe('plane');
    expect(trips[1].mode).toBe('car');
    expect(trips[2].mode).toBe('train');
    expect(trips[2].title).toBe('Taj');
    expect(trips[0].stops[0]).toMatchObject({ name: 'Delhi', lat: P.delhi.lat, lng: P.delhi.lng, countryCode: 'IN' });
    expect(new Set(trips.flatMap((t) => [t.id, ...t.stops.map((s) => s.id)])).size).toBe(9);
  });

  it('drops unresolved stops, keeps the rest, and discards trips left with one stop', () => {
    const parsed = parseItinerary('Delhi -> Atlantis -> Agra, Delhi -> El Dorado', resolver);
    const trips = tripsFromParsed(parsed);
    expect(trips).toHaveLength(1);
    expect(trips[0].stops.map((s) => s.name)).toEqual(['Delhi', 'Agra']);
  });

  it('uses late geocoding results for unresolved stops', () => {
    const parsed = parseItinerary('Delhi -> Atlantis (ship)', resolver);
    const trips = tripsFromParsed(parsed, { Atlantis: { name: 'Atlantis (found)', lat: 31, lng: -24 } });
    expect(trips).toHaveLength(1);
    expect(trips[0].mode).toBe('ship');
    expect(trips[0].stops[1]).toMatchObject({ name: 'Atlantis', lat: 31, lng: -24 });
  });

  it('keeps per-leg modes on the arriving stop', () => {
    const [t] = tripsFromParsed(parseItinerary('Delhi -> Agra (train) -> Jaipur (bus)', resolver));
    expect(t.mode).toBe('train');
    expect(t.stops.map((s) => s.mode)).toEqual([undefined, 'train', 'bus']);
  });
});
