import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  LIMITS,
  LINK_DEFAULTS,
  createProject,
  decodePolyline,
  decodeProject,
  encodePolyline,
  encodeProject,
  normalizeProject,
  serializeProject,
  type LngLat,
} from '../src/engine';
import { P, trip } from './fixtures';

describe('polyline', () => {
  it('matches the reference vector from the format specification', () => {
    const points: LngLat[] = [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]];
    expect(encodePolyline(points)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(points);
  });

  it('round-trips to five decimals, unwrapped longitudes included', () => {
    const points: LngLat[] = [[77.209, 28.6139], [190.12345, -45.5], [-179.99999, 89.99999], [0, 0]];
    const back = decodePolyline(encodePolyline(points));
    back.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(points[i][0], 5);
      expect(p[1]).toBeCloseTo(points[i][1], 5);
    });
  });

  it('handles empty and truncated input', () => {
    expect(encodePolyline([])).toBe('');
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline('_p~iF~ps|U_ul')).toHaveLength(1);
  });
});

describe('share links', () => {
  const tracked = trip([P.delhi, P.agra], 'motorcycle', 'Taj run');
  tracked.track = [[77.209, 28.6139], [77.6, 28], [78.0081, 27.1767]];
  tracked.trackSource = 'roads';
  const mixed = trip([P.delhi, P.agra, P.jaipur], 'train');
  mixed.stops[2].mode = 'bus';
  mixed.color = '#ff00aa';
  const project = createProject([tracked, mixed, trip([P.delhi, P.kathmandu], 'plane')], {
    mapStyle: 'dark-terrain',
    globe: false,
    aspect: '16:9',
    duration: 31,
    title: 'MY 2026, MAPPED',
    subtitle: '@someone ✈️',
    endStats: ['trips', 'regions'],
    showCounter: false,
    avatar: 'data:image/png;base64,AAAA',
  });

  it('round-trips trips, stops, tracks and settings', () => {
    const decoded = decodeProject(encodeProject(project))!;
    expect(decoded).not.toBeNull();
    expect(decoded.settings).toEqual({ ...project.settings, avatar: undefined });
    expect(decoded.trips).toHaveLength(3);
    expect(decoded.trips[0].title).toBe('Taj run');
    expect(decoded.trips[0].mode).toBe('motorcycle');
    expect(decoded.trips[0].trackSource).toBe('roads');
    expect(decoded.trips[0].track).toHaveLength(3);
    expect(decoded.trips[0].track![1][0]).toBeCloseTo(77.6, 5);
    expect(decoded.trips[1].color).toBe('#ff00aa');
    expect(decoded.trips[1].stops.map((s) => s.mode)).toEqual([undefined, undefined, 'bus']);
    expect(decoded.trips[2].stops[1]).toMatchObject({ name: 'Kathmandu', countryCode: 'NP', region: 'Bagmati' });
    expect(decoded.trips[2].stops[1].lat).toBeCloseTo(P.kathmandu.lat, 5);
  });

  it('produces URL-safe text and leaves the avatar out', () => {
    const encoded = encodeProject(project);
    expect(encoded).toMatch(/^r1\.[A-Za-z0-9+\-$]+$/);
    expect(encodeURIComponent(encoded).replace(/%24/g, '$').replace(/%2B/g, '+')).toBe(encoded);
    const big = createProject([], { avatar: `data:image/png;base64,${'A'.repeat(20000)}` });
    expect(encodeProject(big).length).toBeLessThan(200);
  });

  it('stays compact by storing only settings that differ from the defaults', () => {
    const plain = createProject([trip([P.delhi, P.mumbai], 'plane')]);
    expect(encodeProject(plain).length).toBeLessThan(200);
    expect(decodeProject(encodeProject(plain))!.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('rejects garbage', () => {
    expect(decodeProject('')).toBeNull();
    expect(decodeProject('hello')).toBeNull();
    expect(decodeProject('r1.')).toBeNull();
    expect(decodeProject('r1.!!!!')).toBeNull();
    expect(decodeProject('r2.' + encodeProject(project).slice(3))).toBeNull();
  });
});

describe('normalizeProject', () => {
  it('fills defaults for empty or malformed input', () => {
    for (const input of [undefined, null, 42, 'x', [], {}]) {
      const p = normalizeProject(input);
      expect(p.version).toBe(1);
      expect(p.trips).toEqual([]);
      expect(p.settings).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('clamps numbers, rejects unknown enums and drops bad stops', () => {
    const p = normalizeProject({
      name: 'x'.repeat(500),
      settings: { duration: 9999, lineWidth: -4, glow: 7, mapStyle: 'mars', aspect: '4:3', pitch: '45', endStats: ['trips', 'nope', 'trips'], avatar: 'javascript:alert(1)' },
      trips: [
        { mode: 'teleport', color: 'red', stops: [{ name: 'A', lat: 10, lng: 20 }, { name: 'B', lat: 999, lng: 0 }, { lat: 'x' }, null, { name: '', lat: '11', lon: '21', countryCode: 'in' }] },
        'nonsense',
      ],
    });
    expect(p.name).toHaveLength(80);
    expect(p.settings.duration).toBe(180);
    expect(p.settings.lineWidth).toBe(1);
    expect(p.settings.glow).toBe(1);
    expect(p.settings.mapStyle).toBe('satellite-globe');
    expect(p.settings.aspect).toBe('9:16');
    expect(p.settings.pitch).toBe(45);
    expect(p.settings.endStats).toEqual(['trips']);
    expect(p.settings.avatar).toBeUndefined();
    expect(p.trips).toHaveLength(1);
    expect(p.trips[0].mode).toBe('car');
    expect(p.trips[0].color).toBeUndefined();
    expect(p.trips[0].stops.map((s) => [s.name, s.lat, s.lng, s.countryCode])).toEqual([
      ['A', 10, 20, undefined],
      ['Stop', 11, 21, 'IN'],
    ]);
  });

  it('thins an oversized track without cutting off its end', () => {
    const track = Array.from({ length: 12001 }, (_, i) => [i / 1000, Math.sin(i / 40) * 0.01]);
    const p = normalizeProject({ trips: [{ stops: [{ name: 'A', lat: 0, lng: 0 }, { name: 'B', lat: 0, lng: 12 }], track }] });
    const out = p.trips[0].track!;
    expect(out.length).toBeLessThanOrEqual(LIMITS.maxTrackPoints);
    expect(out.length).toBeGreaterThan(100);
    expect(out[0]).toEqual([0, 0]);
    expect(out[out.length - 1][0]).toBeCloseTo(12, 9);
  });

  it('drops track points that are not real numbers instead of turning them into zero', () => {
    const p = normalizeProject({
      trips: [{ stops: [{ name: 'A', lat: 0, lng: 1 }, { name: 'B', lat: 0, lng: 3 }], track: [[1, 0], [null, null], [false, true], ['', ''], ['2', '0'], [3, 0]] }],
    });
    expect(p.trips[0].track).toEqual([[1, 0], [2, 0], [3, 0]]);
  });

  it('repairs duplicate ids', () => {
    const p = normalizeProject({
      trips: [
        { id: 'same', stops: [{ id: 's', name: 'A', lat: 1, lng: 1 }, { id: 's', name: 'B', lat: 2, lng: 2 }] },
        { id: 'same', stops: [] },
      ],
    });
    const ids = p.trips.flatMap((t) => [t.id, ...t.stops.map((s) => s.id)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('round-trips its own JSON export', () => {
    const original = createProject([trip([P.delhi, P.agra, P.jaipur], 'bus', 'Triangle')], { palette: 'ocean-cyan' });
    expect(normalizeProject(JSON.parse(serializeProject(original)))).toEqual(original);
  });
});

describe('share links and app defaults', () => {
  it('a link made before the map credit was on by default still opens with it off', () => {
    const before = createProject([], { showCredit: false });
    const link = encodeProject(before);
    expect(link).not.toContain('showCredit');
    expect(decodeProject(link)?.settings.showCredit).toBe(false);
  });

  it('a new link carries the credit setting it was made with', () => {
    expect(DEFAULT_SETTINGS.showCredit).toBe(true);
    expect(decodeProject(encodeProject(createProject([])))?.settings.showCredit).toBe(true);
  });

  // Changing a value here changes what every link already shared shows. Pin the old value in
  // LINK_DEFAULTS instead, then update this snapshot only for a setting that is new.
  it('the values a link leaves out are frozen', () => {
    expect(LINK_DEFAULTS).toMatchInlineSnapshot(`
      {
        "arc": 0.5,
        "aspect": "9:16",
        "avatar": undefined,
        "cameraMode": "follow",
        "duration": 24,
        "endCardStyle": "dark",
        "endStats": [
          "trips",
          "places",
          "countries",
        ],
        "globe": true,
        "glow": 0.7,
        "lineWidth": 5,
        "mapStyle": "satellite-globe",
        "marker": "vehicle",
        "orbit": 16,
        "palette": "neon-prism",
        "pitch": 35,
        "showCounter": true,
        "showCountryReveal": false,
        "showCredit": false,
        "showEndCard": true,
        "showFlags": true,
        "showLabels": true,
        "showMapLabels": false,
        "showTripCard": true,
        "subtitle": "",
        "terrain3d": false,
        "terrainExaggeration": 1.5,
        "title": "MY 2026, MAPPED",
        "unit": "km",
        "year": "2026",
        "zoomOffset": 0,
      }
    `);
  });
});
