import { describe, expect, it } from 'vitest';
import {
  autoTitle,
  compileItinerary,
  decodeProject,
  encodeLink,
  flightPattern,
  haversineKm,
  joinRoadRuns,
  legMode,
  normalizeProject,
  paletteColor,
  pathLengthKm,
  positionAtKm,
  roadRuns,
  routeFits,
  routeLabel,
  tripKm,
  type LngLat,
  type Trip,
} from '../src/engine';
import { P, project, trip } from './fixtures';

const ll = (p: { lng: number; lat: number }): LngLat => [p.lng, p.lat];

describe('compileItinerary distances', () => {
  it('measures a single leg with the haversine distance, not the bowed drawing', () => {
    const it1 = compileItinerary(project([trip([P.delhi, P.mumbai], 'plane')], { arc: 1 }));
    expect(it1.trips[0].km).toBeCloseTo(haversineKm(ll(P.delhi), ll(P.mumbai)), 6);
    expect(pathLengthKm(it1.trips[0].points)).toBeGreaterThan(it1.trips[0].km);
  });

  it('adds up legs within a trip and trips within the itinerary', () => {
    const a = trip([P.delhi, P.agra, P.jaipur, P.delhi]);
    const b = trip([P.delhi, P.kathmandu], 'plane');
    const compiled = compileItinerary(project([a, b]));
    const expectedA =
      haversineKm(ll(P.delhi), ll(P.agra)) + haversineKm(ll(P.agra), ll(P.jaipur)) + haversineKm(ll(P.jaipur), ll(P.delhi));
    const expectedB = haversineKm(ll(P.delhi), ll(P.kathmandu));
    expect(compiled.trips[0].km).toBeCloseTo(expectedA, 6);
    expect(compiled.trips[0].legs.map((l) => l.km).reduce((x, y) => x + y, 0)).toBeCloseTo(expectedA, 6);
    expect(compiled.totalKm).toBeCloseTo(expectedA + expectedB, 6);
    expect(compiled.stats.km).toBe(compiled.totalKm);
    expect(tripKm(a)).toBeCloseTo(expectedA, 6);
  });

  it('uses the recorded track length when a trip has one', () => {
    const t = trip([P.delhi, P.agra]);
    t.track = [ll(P.delhi), [77.7, 28.1], [77.9, 27.6], ll(P.agra)];
    const compiled = compileItinerary(project([t]));
    expect(compiled.trips[0].km).toBeCloseTo(pathLengthKm(t.track), 6);
    expect(compiled.trips[0].km).toBeGreaterThan(haversineKm(ll(P.delhi), ll(P.agra)));
    expect(compiled.trips[0].points).toHaveLength(4);
  });

  it('is empty for no trips and skips trips with fewer than two stops', () => {
    expect(compileItinerary(project([])).trips).toHaveLength(0);
    expect(compileItinerary(project([])).bounds).toBeNull();
    const compiled = compileItinerary(project([trip([P.delhi]), trip([P.delhi, P.agra]), trip([])]));
    expect(compiled.trips).toHaveLength(1);
    expect(compiled.trips[0].index).toBe(0);
    expect(compiled.stats.trips).toBe(1);
  });
});

describe('compiled geometry', () => {
  const compiled = compileItinerary(project([trip([P.delhi, P.agra, P.jaipur])]));
  const t = compiled.trips[0];

  it('keeps cumulative distance aligned with points and monotonic', () => {
    expect(t.cumKm).toHaveLength(t.points.length);
    expect(t.cumKm[0]).toBe(0);
    for (let i = 1; i < t.cumKm.length; i++) expect(t.cumKm[i]).toBeGreaterThanOrEqual(t.cumKm[i - 1]);
    expect(t.cumKm[t.cumKm.length - 1]).toBeCloseTo(t.km, 9);
  });

  it('places each stop on the path', () => {
    expect(t.stopIndex[0]).toBe(0);
    expect(t.stopIndex[2]).toBe(t.points.length - 1);
    expect(t.points[t.stopIndex[1]][0]).toBeCloseTo(P.agra.lng, 6);
    expect(t.points[t.stopIndex[1]][1]).toBeCloseTo(P.agra.lat, 6);
    expect(t.stopKm[1]).toBeCloseTo(haversineKm(ll(P.delhi), ll(P.agra)), 6);
    expect(t.legs[1].startIndex).toBe(t.stopIndex[1]);
  });

  it('interpolates positions along the path', () => {
    expect(positionAtKm(t, -5).point).toEqual(t.points[0]);
    expect(positionAtKm(t, t.km + 5).point).toEqual(t.points[t.points.length - 1]);
    const atAgra = positionAtKm(t, t.stopKm[1]).point;
    expect(haversineKm(atAgra, ll(P.agra))).toBeLessThan(0.01);
    const half = positionAtKm(t, t.km / 2);
    expect(half.frac).toBeGreaterThanOrEqual(0);
    expect(half.frac).toBeLessThanOrEqual(1);
    expect(half.index).toBeLessThan(t.points.length - 1);
  });

  it('snaps intermediate stops to a track in order', () => {
    const tracked = trip([P.delhi, P.agra, P.jaipur]);
    tracked.track = [ll(P.delhi), [77.6, 27.9], ll(P.agra), [77, 27], ll(P.jaipur)];
    const c = compileItinerary(project([tracked])).trips[0];
    expect(c.stopIndex).toEqual([0, 2, 4]);
    expect(c.legs).toHaveLength(2);
    expect(c.legs[0].km + c.legs[1].km).toBeCloseTo(c.km, 9);
  });

  it('places a stop that falls inside a long track segment at its true distance', () => {
    const tracked = trip([
      { name: 'A', lat: 0, lng: 0 },
      { name: 'B', lat: 0, lng: 0.2 },
      { name: 'C', lat: 0, lng: 1 },
    ]);
    tracked.track = [[0, 0], [1, 0]];
    const c = compileItinerary(project([tracked])).trips[0];
    expect(c.stopKm[0]).toBe(0);
    expect(c.stopKm[1]).toBeCloseTo(22.24, 1);
    expect(c.stopKm[2]).toBeCloseTo(111.195, 2);
    expect(c.points).toHaveLength(3);
    expect(c.km).toBeCloseTo(111.195, 2);
  });

  it('keeps stops in travel order on an out-and-back track', () => {
    const tracked = trip([
      { name: 'Home', lat: 0, lng: 0 },
      { name: 'Out', lat: 0, lng: 0.5 },
      { name: 'Turn', lat: 0, lng: 1 },
      { name: 'Back', lat: 0, lng: 0.5 },
      { name: 'Home', lat: 0, lng: 0 },
    ]);
    tracked.track = [[0, 0], [1, 0], [0, 0]];
    const c = compileItinerary(project([tracked])).trips[0];
    for (let i = 1; i < c.stopIndex.length; i++) expect(c.stopIndex[i]).toBeGreaterThan(c.stopIndex[i - 1]);
    expect(c.stopKm.map((km) => Math.round(km))).toEqual([0, 56, 111, 167, 222]);
  });

  it('draws straight great circles when the arc setting is zero', () => {
    const flat = compileItinerary(project([trip([P.delhi, P.mumbai])], { arc: 0 })).trips[0];
    expect(pathLengthKm(flat.points)).toBeCloseTo(flat.km, 3);
  });

  it('keeps a path continuous across the antimeridian', () => {
    const pacific = compileItinerary(project([trip([P.tokyo, P.losAngeles, P.tokyo], 'plane')])).trips[0];
    for (let i = 1; i < pacific.points.length; i++) {
      expect(Math.abs(pacific.points[i][0] - pacific.points[i - 1][0])).toBeLessThan(30);
    }
    expect(pacific.km).toBeCloseTo(2 * haversineKm(ll(P.tokyo), ll(P.losAngeles)), 4);
  });
});

describe('itinerary metadata', () => {
  it('counts unique places, countries and regions', () => {
    const compiled = compileItinerary(
      project([trip([P.delhi, P.varanasi]), trip([P.delhi, P.kathmandu]), trip([P.delhi, P.agra, P.delhi])]),
    );
    expect(compiled.stats.places).toBe(4);
    expect(compiled.stats.countries).toBe(2);
    expect(compiled.stats.countryCodes).toEqual(['IN', 'NP']);
    expect(compiled.stats.regions).toBe(3);
    expect(compiled.home?.name).toBe('Delhi');
  });

  it('frames trips either side of the antimeridian in one copy of the world', () => {
    const east = { name: 'East', lat: 0, lng: 179 };
    const west = { name: 'West', lat: 0, lng: -179 };
    const compiled = compileItinerary(project([trip([east, west]), trip([west, east])], { arc: 0 }));
    expect(compiled.bounds!.east - compiled.bounds!.west).toBeCloseTo(2, 6);
    expect(compiled.totalKm).toBeCloseTo(444.78, 1);
    for (const t of compiled.trips) expect(t.bounds.west).toBeGreaterThanOrEqual(compiled.bounds!.west);
  });

  it('times each first country visit by the stop that reaches it', () => {
    const compiled = compileItinerary(project([trip([P.london, P.paris, P.rome], 'train'), trip([P.rome, P.delhi], 'plane')]));
    const [europe, india] = compiled.trips;
    expect(europe.countryEvents.map((e) => e.code)).toEqual(['GB', 'FR', 'IT']);
    expect(europe.countryEvents[0].km).toBe(0);
    expect(europe.countryEvents[1].km).toBeCloseTo(europe.stopKm[1], 9);
    expect(europe.countryEvents[2].km).toBeCloseTo(europe.km, 9);
    expect(india.countryEvents).toEqual([{ code: 'IN', km: india.km }]);
  });

  it('records the countries each trip reaches first', () => {
    const compiled = compileItinerary(project([trip([P.delhi, P.agra]), trip([P.delhi, P.kathmandu]), trip([P.delhi, P.mumbai])]));
    expect(compiled.trips.map((t) => t.newCountries)).toEqual([['IN'], ['NP'], []]);
  });

  it('assigns palette colours by trip order and honours overrides', () => {
    const a = trip([P.delhi, P.agra]);
    const b = trip([P.delhi, P.jaipur]);
    b.color = '#123456';
    const compiled = compileItinerary(project([a, b], { palette: 'sunset-gold' }));
    expect(compiled.trips[0].color).toBe(paletteColor('sunset-gold', 0));
    expect(compiled.trips[1].color).toBe('#123456');
  });

  it('resolves per-leg transport modes', () => {
    const t = trip([P.delhi, P.agra, P.jaipur], 'train');
    t.stops[2].mode = 'bus';
    expect(legMode(t, 0)).toBe('train');
    expect(legMode(t, 1)).toBe('bus');
    expect(compileItinerary(project([t])).trips[0].legs.map((l) => l.mode)).toEqual(['train', 'bus']);
  });

  it('builds titles and route labels', () => {
    expect(autoTitle(trip([P.delhi, P.varanasi]))).toBe('Varanasi');
    expect(autoTitle(trip([P.delhi, P.agra, P.jaipur, P.delhi]))).toBe('Agra + Jaipur');
    expect(autoTitle(trip([P.delhi, P.agra, P.jaipur, P.mumbai, P.varanasi]))).toBe('Agra + Jaipur + 2 more');
    expect(routeLabel(trip([P.delhi, P.agra]))).toBe('Delhi → Agra');
    expect(routeLabel(trip([P.delhi, P.agra, P.jaipur, P.mumbai, P.varanasi]))).toBe('Delhi → Agra → … → Varanasi');
    const titled = trip([P.delhi, P.agra], 'car', 'Taj at sunrise');
    expect(compileItinerary(project([titled])).trips[0].title).toBe('Taj at sunrise');
  });
});

describe('road routes on trips that also fly', () => {
  const delhi = { name: 'Delhi', lat: 28.61, lng: 77.21 };
  const agra = { name: 'Agra', lat: 27.18, lng: 78.01 };
  const leh = { name: 'Leh', lat: 34.15, lng: 77.58 };
  const nubra = { name: 'Nubra Valley', lat: 34.69, lng: 77.57 };
  const pangong = { name: 'Pangong Tso', lat: 33.76, lng: 78.67 };
  const road = (...points: LngLat[]): LngLat[] => points;
  const ride = road(ll(leh), [77.6, 34.4], ll(nubra), [78.1, 34.2], ll(pangong));

  /** Delhi to Leh by air, then on by motorcycle, with the road route of the ride. */
  const flyThenRide = (routed = true) => {
    const t = trip([delhi, leh, nubra, pangong], 'motorcycle');
    t.stops[1].mode = 'plane';
    if (routed) Object.assign(t, { track: ride, trackSource: 'roads', trackCuts: [] });
    return t;
  };

  /** Drive, fly, ride: two ground stretches with a flight between them. */
  const driveFlyRide = () => {
    const t = trip([delhi, agra, leh, nubra], 'car');
    t.stops[2].mode = 'plane';
    const first = road(ll(delhi), [77.6, 27.9], ll(agra));
    const second = road(ll(leh), [77.6, 34.4], ll(nubra));
    Object.assign(t, { track: [...first, ...second], trackSource: 'roads', trackCuts: [first.length] });
    return { t, first, second };
  };

  it('splits a trip into its ground stretches and names which legs fly', () => {
    expect(roadRuns(trip([delhi, leh, nubra]))).toEqual([{ from: 0, to: 2 }]);
    expect(roadRuns(flyThenRide(false))).toEqual([{ from: 1, to: 3 }]);
    expect(flightPattern(flyThenRide(false))).toBe('fgg');
    expect(roadRuns(trip([delhi, leh, nubra], 'plane'))).toEqual([]);
    expect(roadRuns(driveFlyRide().t)).toEqual([{ from: 0, to: 1 }, { from: 2, to: 3 }]);
    const flyOut = trip([leh, nubra, delhi], 'car');
    flyOut.stops[2].mode = 'plane';
    expect(roadRuns(flyOut)).toEqual([{ from: 0, to: 1 }]);
  });

  it('draws the flight as an arc and keeps the road for the ground legs', () => {
    const t = flyThenRide();
    const c = compileItinerary(project([t], { arc: 1 })).trips[0];
    expect(c.points[0]).toEqual(ll(delhi));
    expect(c.legs[0].km).toBeCloseTo(haversineKm(ll(delhi), ll(leh)), 6);
    // The flight is bowed, so its drawn line is longer than the distance it counts.
    expect(pathLengthKm(c.points.slice(0, c.stopIndex[1] + 1))).toBeGreaterThan(c.legs[0].km);
    expect(c.legs[1].km + c.legs[2].km).toBeCloseTo(pathLengthKm(ride), 6);
    expect(c.km).toBeCloseTo(c.legs.reduce((sum, leg) => sum + leg.km, 0), 6);
    expect(c.points[c.points.length - 1]).toEqual(ll(pangong));
    expect(tripKm(t)).toBeCloseTo(c.km, 6);
  });

  it('never draws the gap between two road stretches as road', () => {
    const { t, first, second } = driveFlyRide();
    const c = compileItinerary(project([t], { arc: 1 })).trips[0];
    expect(c.legs.map((leg) => leg.mode)).toEqual(['car', 'plane', 'car']);
    expect(c.legs[0].km).toBeCloseTo(pathLengthKm(first), 6);
    expect(c.legs[1].km).toBeCloseTo(haversineKm(ll(agra), ll(leh)), 6);
    expect(c.legs[1].endIndex - c.legs[1].startIndex).toBeGreaterThan(1);
    expect(c.legs[2].km).toBeCloseTo(pathLengthKm(second), 6);
    expect(tripKm(t)).toBeCloseTo(c.km, 6);
  });

  it('keeps each stop on its own stretch when another stretch passes closer to it', () => {
    // The drive ends 5 km short of B, and the later ride passes right over B.
    const a = { name: 'A', lat: 0, lng: 0 };
    const b = { name: 'B', lat: 0, lng: 1 };
    const c = { name: 'C', lat: 0, lng: 10 };
    const d = { name: 'D', lat: 0.5, lng: 1 };
    const t = trip([a, b, c, d], 'car');
    t.stops[2].mode = 'plane';
    const first = road([0, 0], [0.955, 0]);
    const second = road([10, 0], [1, 0], [1, 0.5]);
    Object.assign(t, { track: [...first, ...second], trackSource: 'roads', trackCuts: [2] });
    const compiled = compileItinerary(project([t])).trips[0];
    expect(compiled.legs[0].km).toBeCloseTo(pathLengthKm(first), 6);
    expect(compiled.legs[1].km).toBeCloseTo(haversineKm([0.955, 0], [10, 0]), 6);
    expect(compiled.legs[2].km).toBeCloseTo(pathLengthKm(second), 6);
  });

  it('finds a stretch that ends where it began, before a flight out', () => {
    const t = trip([leh, nubra, leh, delhi], 'motorcycle');
    t.stops[3].mode = 'plane';
    const loop = road(ll(leh), [77.6, 34.4], ll(nubra), [77.6, 34.4], ll(leh));
    Object.assign(t, { track: loop, trackSource: 'roads', trackCuts: [] });
    const c = compileItinerary(project([t])).trips[0];
    expect(c.legs[0].km).toBeCloseTo(pathLengthKm(loop) / 2, 6);
    expect(c.legs[0].km + c.legs[1].km).toBeCloseTo(pathLengthKm(loop), 6);
    expect(c.legs[2].km).toBeCloseTo(haversineKm(ll(leh), ll(delhi)), 6);
    expect(haversineKm(c.points[c.points.length - 1], ll(delhi))).toBeLessThan(1e-6);
  });

  it('keeps one unbroken line when the flight crosses the date line', () => {
    const fiji = { name: 'Nadi', lat: -17.8, lng: 177.4 };
    const apia = { name: 'Apia', lat: -13.83, lng: -171.77 };
    const beach = { name: 'Lalomanu', lat: -14.04, lng: -171.43 };
    const t = trip([fiji, apia, beach], 'car');
    t.stops[1].mode = 'plane';
    const drive = road(ll(apia), [-171.6, -13.95], ll(beach));
    Object.assign(t, { track: drive, trackSource: 'roads', trackCuts: [] });
    const c = compileItinerary(project([t])).trips[0];
    for (let i = 1; i < c.points.length; i++) expect(Math.abs(c.points[i][0] - c.points[i - 1][0])).toBeLessThan(5);
    expect(c.legs[1].km).toBeCloseTo(pathLengthKm(drive), 6);
  });

  it('does not use a road route that does not say where its stretches are', () => {
    const arcs = (t: Trip) => t.stops.slice(1).reduce((sum, s, i) => sum + haversineKm(ll(t.stops[i]), ll(s)), 0);
    const cases: Array<[string, Trip]> = [];
    const old = flyThenRide(false);
    // A route made before flights were left out: one line for the whole trip, the flight included.
    Object.assign(old, { track: [ll(delhi), [76.8, 30.7], ...ride], trackSource: 'roads' });
    cases.push(['no cuts', old]);
    const wrongCount = flyThenRide();
    wrongCount.trackCuts = [2];
    cases.push(['one cut too many', wrongCount]);
    const { t: short } = driveFlyRide();
    short.trackCuts = [1];
    cases.push(['a stretch of one point', short]);
    const { t: fraction } = driveFlyRide();
    fraction.trackCuts = [2.5];
    cases.push(['a cut between points', fraction]);
    const grounded = trip([delhi, agra, leh]);
    Object.assign(grounded, { track: road(ll(delhi), ll(agra), ll(leh)), trackSource: 'roads', trackCuts: [] });
    cases.push(['cuts on a trip that never flies', grounded]);
    const allAir = trip([delhi, leh, nubra], 'plane');
    Object.assign(allAir, { track: road(ll(delhi), ll(leh), ll(nubra)), trackSource: 'roads', trackCuts: [] });
    cases.push(['every leg a flight', allAir]);
    for (const [name, t] of cases) {
      expect(routeFits(t), name).toBe(false);
      expect(compileItinerary(project([t])).trips[0].km, name).toBeCloseTo(arcs(t), 6);
      expect(tripKm(t), name).toBeCloseTo(arcs(t), 6);
      // Opening such a trip removes the route, so the editor does not call it a road route.
      const opened = normalizeProject(project([t])).trips[0];
      expect(opened.track, name).toBeUndefined();
      expect(opened.trackCuts, name).toBeUndefined();
    }
  });

  it('keeps a fitting route through a saved map and through a share link', () => {
    const { t } = driveFlyRide();
    const before = compileItinerary(project([t])).trips[0];
    const saved = normalizeProject(JSON.parse(JSON.stringify(project([t])))).trips[0];
    expect(saved.trackCuts).toEqual(t.trackCuts);
    expect(saved.track).toEqual(t.track);
    const link = encodeLink(project([t]));
    expect(link).not.toBeNull();
    const shared = decodeProject(link!)!;
    expect(shared.trips[0].trackCuts).toEqual(t.trackCuts);
    const after = compileItinerary(shared).trips[0];
    expect(after.legs.map((leg) => leg.mode)).toEqual(before.legs.map((leg) => leg.mode));
    after.legs.forEach((leg, i) => expect(leg.km).toBeCloseTo(before.legs[i].km, 1));
  });

  it('removes a route whose track had to be thinned, since its cuts count points', () => {
    const long = (from: number): LngLat[] => Array.from({ length: 900 }, (_, i) => [from + i * 0.001, 27 + Math.sin(i / 9) * 0.01]);
    const t = trip([delhi, agra, leh, nubra], 'car');
    t.stops[2].mode = 'plane';
    Object.assign(t, { track: [...long(77), ...long(78)], trackSource: 'roads', trackCuts: [900] });
    expect(routeFits(t)).toBe(true);
    expect(normalizeProject(project([t])).trips[0].track).toBeUndefined();
  });

  it('follows a recorded GPX line for every leg, flights included', () => {
    const t = flyThenRide(false);
    Object.assign(t, { track: road(ll(delhi), [77, 31], ...ride), trackSource: 'gpx' });
    const c = compileItinerary(project([t])).trips[0];
    expect(c.km).toBeCloseTo(pathLengthKm(t.track!), 6);
    expect(c.points).toHaveLength(t.track!.length);
    expect(normalizeProject(project([t])).trips[0].track).toEqual(t.track);
  });

  it('joins road stretches in order and says where each one starts', () => {
    const a = road([0, 0], [0.5, 0.2], [1, 0]);
    const b = road([5, 5], [5.5, 5.2], [6, 5], [7, 5]);
    const c = road([9, 9], [9.5, 9]);
    expect(joinRoadRuns([a, b, c], 1500)).toEqual({ track: [...a, ...b, ...c], cuts: [3, 7] });
    expect(joinRoadRuns([a], 1500)).toEqual({ track: a, cuts: [] });
  });

  it('thins joined stretches to the limit, keeping both ends of every stretch', () => {
    const long = (from: number, n: number): LngLat[] => Array.from({ length: n }, (_, i) => [from + i * 0.01, Math.sin(i / 7) * 0.2]);
    const few = [long(0, 400), long(50, 400), long(100, 400)];
    const joined = joinRoadRuns(few, 300);
    expect(joined.track.length).toBeLessThanOrEqual(300);
    // Many short stretches: flooring each share must not push the total past the limit.
    const many = Array.from({ length: 39 }, (_, k) => long(k * 10, 60));
    const packed = joinRoadRuns(many, 1500);
    expect(packed.track.length).toBeLessThanOrEqual(1500);
    for (const [lines, result] of [[few, joined], [many, packed]] as const) {
      const edges = [0, ...result.cuts, result.track.length];
      lines.forEach((line, k) => {
        expect(edges[k + 1] - edges[k]).toBeGreaterThanOrEqual(2);
        expect(result.track[edges[k]]).toEqual(line[0]);
        expect(result.track[edges[k + 1] - 1]).toEqual(line[line.length - 1]);
      });
    }
  });
});
