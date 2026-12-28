import LZString from 'lz-string';
import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  LINK_LIMITS,
  capStops,
  compileItinerary,
  createProject,
  createTrip,
  cutByLimits,
  decodeProject,
  encodeLink,
  encodeProject,
  growthPastLimits,
  inflateLink,
  normalizeProject,
  parseGpx,
  serializeProject,
  thinList,
  tripsFromGpx,
  type LngLat,
  type Project,
} from '../src/engine';

const pack = (text: string) => LZString.compressToEncodedURIComponent(text);

describe('bounded link unpacking', () => {
  it('gives the same text as lz-string for ordinary input', () => {
    const samples = [
      'a',
      'hello hello hello hello',
      JSON.stringify({ v: 1, n: 'Ladakh by road', t: [{ m: 2, s: [['Leh', 34.165, 77.584, 'IN', 'Ladakh']] }] }),
      'दिल्ली से गोवा → Zürich, São Paulo, 東京 😀',
      'ab'.repeat(5000),
      Array.from({ length: 4000 }, (_, i) => String.fromCharCode(32 + ((i * 7919) % 2000))).join(''),
    ];
    for (const sample of samples) {
      const packed = pack(sample);
      expect(inflateLink(packed, 1_000_000)).toBe(LZString.decompressFromEncodedURIComponent(packed));
      expect(inflateLink(packed, 1_000_000)).toBe(sample);
    }
  });

  it('stops as soon as the output passes the limit', () => {
    const bomb = pack('a'.repeat(300_000));
    expect(bomb.length).toBeLessThan(3_000);
    expect(inflateLink(bomb, 100_000)).toBeNull();
    expect(inflateLink(pack('a'.repeat(1000)), 1000)).toBe('a'.repeat(1000));
    expect(inflateLink(pack('a'.repeat(1001)), 1000)).toBeNull();
  });

  it('returns null for input that is empty, cut short or not packed text', () => {
    const packed = pack('The quick brown fox jumps over the lazy dog, twice over.');
    expect(inflateLink('', 1000)).toBeNull();
    expect(inflateLink(packed.slice(0, packed.length - 6), 1000)).toBeNull();
    expect(inflateLink('not-a-real-link', 1000)).toBeFalsy();
  });
});

describe('share link limits', () => {
  // Made by the app as it was before the map credit was on by default (commit 0d0a8ba).
  const OLD_LINK = 'r1.N4IgbiBcCMA0IDsogPIBsAmACNBLBA1iPAM5TAC+8ALlANqgC2UADKfXSACICmaAFrmIAmABwA6AGxwA7DPHC4IAJIA5EAF1YnAOIB7AIbFoAVnEBmWDIAs46MPhrNWxMn1GKGikA';

  it('still opens a link made by an earlier version, with the settings it had then', () => {
    const project = decodeProject(OLD_LINK);
    expect(project?.name).toBe('Old link');
    expect(project?.trips[0].stops.map((stop) => stop.name)).toEqual(['Delhi', 'Goa']);
    expect(project?.trips[0].mode).toBe('plane');
    expect(project?.settings.showCredit).toBe(false);
  });

  // The limits are passed in so the test does not have to build megabytes of text.
  it('refuses a short link that would unpack past the limit', () => {
    const bomb = 'r1.' + pack(JSON.stringify({ v: 1, n: 'x'.repeat(200_000), s: {}, t: [] }));
    expect(bomb.length).toBeLessThan(3_000);
    expect(decodeProject(bomb, { encodedChars: 3_000, jsonChars: 50_000 })).toBeNull();
    expect(decodeProject(bomb, { encodedChars: 3_000, jsonChars: 500_000 })?.name).toHaveLength(80);
  });

  it('has limits far above a full year of trips', () => {
    expect(LINK_LIMITS.encodedChars).toBeGreaterThanOrEqual(400_000);
    expect(LINK_LIMITS.jsonChars).toBeGreaterThanOrEqual(10 * LINK_LIMITS.encodedChars);
  });

  it('refuses a link longer than the limit', () => {
    expect(decodeProject('r1.' + 'A'.repeat(LINK_LIMITS.encodedChars + 1))).toBeNull();
  });

  it('does not make a link the app would refuse to open', () => {
    // Tracks that do not compress: seeded random points.
    let state = 12345;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    const noisy = (): LngLat[] => Array.from({ length: 400 }, () => [random() * 360 - 180, random() * 170 - 85]);
    const trips = Array.from({ length: 4 }, () => ({ ...createTrip([{ name: 'A', lat: 0, lng: 0 }, { name: 'B', lat: 1, lng: 1 }]), track: noisy(), trackSource: 'gpx' as const }));
    const big = createProject(trips);
    const limits = { encodedChars: 10_000, jsonChars: 1_000_000 };
    expect(encodeProject(big).length).toBeGreaterThan(limits.encodedChars);
    expect(encodeLink(big, limits)).toBeNull();
    expect(decodeProject(encodeProject(big), limits)).toBeNull();
    expect(decodeProject(encodeLink(big)!)?.trips).toHaveLength(4);
  });
});

describe('limits on untrusted projects', () => {
  const stop = (i: number) => ({ name: `S${i}`, lat: (i % 80) - 40, lng: (i % 300) - 150 });

  it('keeps the first trips of a project with too many', () => {
    const trips = Array.from({ length: LIMITS.maxTrips + 50 }, (_, i) => ({ title: `T${i}`, stops: [stop(i), stop(i + 1)] }));
    const project = normalizeProject({ trips });
    expect(project.trips).toHaveLength(LIMITS.maxTrips);
    expect(project.trips[0].title).toBe('T0');
  });

  it('keeps the first stops of a trip with too many', () => {
    const stops = Array.from({ length: LIMITS.maxStops + 30 }, (_, i) => stop(i));
    expect(normalizeProject({ trips: [{ stops }] }).trips[0].stops).toHaveLength(LIMITS.maxStops);
  });

  it('thins an enormous track without cutting its end off', () => {
    const track = Array.from({ length: LIMITS.maxTrackInput * 3 }, (_, i) => [77 + i * 1e-6, 28 + Math.sin(i / 500) * 0.01]);
    const out = normalizeProject({ trips: [{ stops: [stop(1), stop(2)], track }] }).trips[0].track!;
    expect(out.length).toBeLessThanOrEqual(LIMITS.maxTrackPoints);
    expect(out[0]).toEqual(track[0]);
    expect(out[out.length - 1]).toEqual(track[track.length - 1]);
  });
});

describe('limits never trim work that is already saved', () => {
  const place = (i: number) => ({ name: `P${i}`, lat: (i % 80) - 40, lng: (i % 300) - 150 });
  const big = (trips: number, stops = 2): Project =>
    createProject(Array.from({ length: trips }, (_, t) => createTrip(Array.from({ length: stops }, (_, s) => place(t + s)), 'car', `T${t}`)));

  it('reopening saved work keeps every trip and stop, however many', () => {
    const saved = JSON.parse(JSON.stringify(big(LIMITS.maxTrips + 1)));
    expect(normalizeProject(saved, { caps: false }).trips).toHaveLength(LIMITS.maxTrips + 1);
    const long = JSON.parse(JSON.stringify(big(1, LIMITS.maxStops + 1)));
    expect(normalizeProject(long, { caps: false }).trips[0].stops).toHaveLength(LIMITS.maxStops + 1);
  });

  it('an edit may not grow a map past a limit', () => {
    const full = big(LIMITS.maxTrips);
    const grown = { ...full, trips: [...full.trips, createTrip([place(1), place(2)])] };
    expect(growthPastLimits(full, grown)).toBe('trips');
    const trip = big(1, LIMITS.maxStops);
    const longer = { ...trip, trips: [{ ...trip.trips[0], stops: [...trip.trips[0].stops, { id: 'x', ...place(9) }] }] };
    expect(growthPastLimits(trip, longer)).toBe('stops');
    expect(growthPastLimits(big(3), big(4))).toBeNull();
  });

  it('a map already past a limit can still be edited, renamed and shrunk', () => {
    const over = big(LIMITS.maxTrips + 5);
    expect(growthPastLimits(over, { ...over, name: 'Renamed' })).toBeNull();
    expect(growthPastLimits(over, { ...over, trips: over.trips.slice(1) })).toBeNull();
    expect(growthPastLimits(over, { ...over, trips: [...over.trips, createTrip([place(1), place(2)])] })).toBe('trips');
    const longTrip = big(1, LIMITS.maxStops + 5);
    const renamed = { ...longTrip, trips: [{ ...longTrip.trips[0], title: 'Renamed' }] };
    expect(growthPastLimits(longTrip, renamed)).toBeNull();
  });

  it('a route named only by waypoints keeps its whole line when its stops are sampled', () => {
    // 201 waypoints up a valley, with one far detour that even sampling is free to drop.
    const points = Array.from({ length: 201 }, (_, i) => (i === 100 ? [28.1, 77.6] : [28 + i * 0.0005, 77]));
    const gpx = `<gpx>${points.map(([lat, lon], i) => `<wpt lat="${lat}" lon="${lon}"><name>W${i}</name></wpt>`).join('')}</gpx>`;
    const [trip] = tripsFromGpx(parseGpx(gpx));
    expect(trip.stops).toHaveLength(201);
    const km = (t: typeof trip) => compileItinerary(createProject([t])).totalKm;
    const whole = km(trip);
    expect(whole).toBeGreaterThan(100);

    const { trip: capped, dropped } = capStops(trip);
    expect(dropped).toBe(1);
    expect(capped.stops).toHaveLength(LIMITS.maxStops);
    expect(capped.stops[0].name).toBe('W0');
    expect(capped.stops[capped.stops.length - 1].name).toBe('W200');
    expect(capped.track).toHaveLength(201);
    expect(km(capped)).toBeCloseTo(whole, 1);
    // Without the kept line, a dropped detour would take its kilometres with it.
    const naive = { ...trip, stops: trip.stops.filter((_, i) => i !== 100) };
    expect(km(naive)).toBeLessThan(whole / 5);
  });

  it('leaves a trip within the limit untouched', () => {
    const trip = big(1, 5).trips[0];
    expect(capStops(trip)).toEqual({ trip, dropped: 0 });
  });

  it('counts what a file loses to the limits', () => {
    const raw = JSON.parse(JSON.stringify(big(LIMITS.maxTrips + 3)));
    raw.trips[0].stops = Array.from({ length: LIMITS.maxStops + 7 }, (_, i) => place(i));
    expect(cutByLimits(raw)).toEqual({ trips: 3, stops: 7 });
    expect(cutByLimits(JSON.parse(JSON.stringify(big(4))))).toEqual({ trips: 0, stops: 0 });
    expect(cutByLimits('nonsense')).toEqual({ trips: 0, stops: 0 });
  });

  it('thins a long list evenly and keeps both ends', () => {
    const items = Array.from({ length: 1001 }, (_, i) => i);
    const out = thinList(items, 11);
    expect(out).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
    expect(thinList([1, 2, 3], 5)).toEqual([1, 2, 3]);
  });
});

describe('what the app writes, it can read back', () => {
  const stops = [{ name: 'A', lat: 0, lng: 0 }, { name: 'B', lat: 1, lng: 1 }];

  it('refuses to make a link that packs small but unpacks past the limit', () => {
    // The same long track on every trip packs to almost nothing and unpacks to a lot.
    const track: LngLat[] = Array.from({ length: 800 }, (_, i) => [77 + i * 0.01, 28 + i * 0.01]);
    const repetitive = createProject(Array.from({ length: 40 }, () => ({ ...createTrip(stops), track, trackSource: 'gpx' as const })));
    const limits = { encodedChars: 1_000_000, jsonChars: 20_000 };
    expect(encodeProject(repetitive).length).toBeLessThan(limits.encodedChars);
    expect(encodeLink(repetitive, limits)).toBeNull();
    expect(encodeLink(repetitive)).not.toBeNull();
  });

  it('every link it does make opens again with every trip', () => {
    for (const count of [1, 7, 60, LIMITS.maxTrips]) {
      const project = createProject(Array.from({ length: count }, () => createTrip(stops)));
      const link = encodeLink(project);
      expect(link).not.toBeNull();
      expect(decodeProject(link!)?.trips).toHaveLength(count);
    }
  });

  it('refuses a link for a trip with more stops than a link can carry back', () => {
    const place = (i: number) => ({ name: `P${i}`, lat: (i % 80) - 40, lng: (i % 300) - 150 });
    const long = createProject([createTrip(Array.from({ length: LIMITS.maxStops + 1 }, (_, i) => place(i)))]);
    expect(encodeLink(long)).toBeNull();
    const full = createProject([createTrip(Array.from({ length: LIMITS.maxStops }, (_, i) => place(i)))]);
    expect(decodeProject(encodeLink(full)!)?.trips[0].stops).toHaveLength(LIMITS.maxStops);
  });

  it('refuses a link for a map with more trips than a link can carry back', () => {
    const over = createProject(Array.from({ length: LIMITS.maxTrips + 1 }, () => createTrip(stops)));
    expect(encodeLink(over)).toBeNull();
  });

  it('saves a project file without indentation, and reads it back whole', () => {
    const project = createProject([createTrip(stops, 'train', 'Trip')], {}, 'Backup');
    const text = serializeProject(project);
    expect(text).not.toContain('\n');
    expect(normalizeProject(JSON.parse(text))).toEqual(project);
  });
});
