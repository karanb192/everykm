import { describe, expect, it } from 'vitest';
import {
  bearingDeg,
  boundsOf,
  cumulativeKm,
  destinationPoint,
  greatCircleArc,
  haversineKm,
  interpolateGreatCircle,
  latFromMercatorY,
  lngFromMercatorX,
  mercatorX,
  mercatorY,
  mixLngLat,
  nearestOnPath,
  nearestPointIndex,
  pathLengthKm,
  simplifyPath,
  unwrapPath,
  wrapLng,
  type LngLat,
} from '../src/engine';

const DELHI: LngLat = [77.209, 28.6139];
const MUMBAI: LngLat = [72.8777, 19.076];
const LONDON: LngLat = [-0.1278, 51.5074];
const NEW_YORK: LngLat = [-74.006, 40.7128];
const TOKYO: LngLat = [139.6503, 35.6762];
const LOS_ANGELES: LngLat = [-118.2437, 34.0522];

describe('haversineKm', () => {
  it('matches published city-pair distances', () => {
    expect(haversineKm(DELHI, MUMBAI)).toBeGreaterThan(1140);
    expect(haversineKm(DELHI, MUMBAI)).toBeLessThan(1160);
    expect(haversineKm(LONDON, NEW_YORK)).toBeCloseTo(5570, -1);
    expect(haversineKm(TOKYO, LOS_ANGELES)).toBeCloseTo(8815, -2);
  });

  it('measures one degree of longitude on the equator as 111.19 km', () => {
    expect(haversineKm([0, 0], [1, 0])).toBeCloseTo(111.195, 2);
  });

  it('is zero for identical points and symmetric', () => {
    expect(haversineKm(DELHI, DELHI)).toBe(0);
    expect(haversineKm(DELHI, MUMBAI)).toBeCloseTo(haversineKm(MUMBAI, DELHI), 9);
  });

  it('takes the short way across the antimeridian', () => {
    expect(haversineKm([179.5, 0], [-179.5, 0])).toBeCloseTo(111.195, 2);
    expect(haversineKm([179.5, 0], [180.5, 0])).toBeCloseTo(111.195, 2);
  });

  it('gives half the circumference for antipodes', () => {
    expect(haversineKm([0, 0], [180, 0])).toBeCloseTo(Math.PI * 6371.0088, 3);
  });
});

describe('bearingDeg', () => {
  it('returns cardinal directions', () => {
    expect(bearingDeg([0, 0], [0, 10])).toBeCloseTo(0, 6);
    expect(bearingDeg([0, 0], [10, 0])).toBeCloseTo(90, 6);
    expect(bearingDeg([0, 10], [0, 0])).toBeCloseTo(180, 6);
    expect(bearingDeg([10, 0], [0, 0])).toBeCloseTo(270, 6);
  });

  it('heads south-southwest from Delhi to Mumbai', () => {
    const b = bearingDeg(DELHI, MUMBAI);
    expect(b).toBeGreaterThan(200);
    expect(b).toBeLessThan(210);
  });

  it('always lands in [0, 360)', () => {
    for (const target of [MUMBAI, LONDON, NEW_YORK, TOKYO, LOS_ANGELES]) {
      const b = bearingDeg(DELHI, target);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(360);
    }
  });
});

describe('destinationPoint', () => {
  it('inverts bearing and distance', () => {
    const km = haversineKm(DELHI, MUMBAI);
    const end = destinationPoint(DELHI, bearingDeg(DELHI, MUMBAI), km);
    expect(end[0]).toBeCloseTo(MUMBAI[0], 4);
    expect(end[1]).toBeCloseTo(MUMBAI[1], 4);
  });

  it('moves the requested distance', () => {
    const end = destinationPoint(LONDON, 77, 432);
    expect(haversineKm(LONDON, end)).toBeCloseTo(432, 6);
  });
});

describe('interpolateGreatCircle', () => {
  it('returns the endpoints at 0 and 1', () => {
    const a = interpolateGreatCircle(LONDON, NEW_YORK, 0);
    const b = interpolateGreatCircle(LONDON, NEW_YORK, 1);
    expect(haversineKm(a, LONDON)).toBeLessThan(1e-6);
    expect(haversineKm(b, NEW_YORK)).toBeLessThan(1e-6);
  });

  it('puts the midpoint the same distance from both ends, north of the rhumb line', () => {
    const mid = interpolateGreatCircle(LONDON, NEW_YORK, 0.5);
    expect(haversineKm(LONDON, mid)).toBeCloseTo(haversineKm(mid, NEW_YORK), 6);
    expect(mid[1]).toBeGreaterThan(51.5);
  });

  it('handles coincident points', () => {
    expect(interpolateGreatCircle(DELHI, DELHI, 0.4)).toEqual(DELHI);
  });
});

describe('greatCircleArc', () => {
  it('starts and ends exactly on the stops', () => {
    const arc = greatCircleArc(DELHI, MUMBAI);
    expect(arc[0]).toEqual(DELHI);
    expect(arc[arc.length - 1][0]).toBeCloseTo(MUMBAI[0], 9);
    expect(arc[arc.length - 1][1]).toBeCloseTo(MUMBAI[1], 9);
  });

  it('stays on the great circle when there is no bow', () => {
    const total = haversineKm(LONDON, NEW_YORK);
    for (const p of greatCircleArc(LONDON, NEW_YORK)) {
      expect(haversineKm(LONDON, p) + haversineKm(p, NEW_YORK)).toBeCloseTo(total, 5);
    }
    expect(pathLengthKm(greatCircleArc(LONDON, NEW_YORK))).toBeCloseTo(total, 3);
  });

  it('honours the segment count', () => {
    expect(greatCircleArc(DELHI, MUMBAI, { segments: 10 })).toHaveLength(11);
  });

  it('keeps longitudes continuous across the antimeridian', () => {
    const arc = greatCircleArc(TOKYO, LOS_ANGELES);
    for (let i = 1; i < arc.length; i++) {
      expect(Math.abs(arc[i][0] - arc[i - 1][0])).toBeLessThan(20);
      expect(arc[i][0]).toBeGreaterThan(arc[i - 1][0]);
    }
    expect(arc[arc.length - 1][0]).toBeCloseTo(LOS_ANGELES[0] + 360, 9);
  });

  it('bows sideways by the requested fraction, to the right for a positive bow', () => {
    const a: LngLat = [0, 0];
    const b: LngLat = [10, 0];
    const km = haversineKm(a, b);
    const right = greatCircleArc(a, b, { segments: 20, bow: 0.2 });
    const left = greatCircleArc(a, b, { segments: 20, bow: -0.2 });
    const mid = right[10];
    expect(mid[1]).toBeLessThan(0);
    expect(left[10][1]).toBeGreaterThan(0);
    expect(haversineKm(mid, [5, 0])).toBeCloseTo(0.2 * km, 0);
    expect(right[0]).toEqual(a);
    expect(right[20][1]).toBeCloseTo(0, 9);
  });

  it('returns a degenerate pair for a zero-length leg', () => {
    expect(greatCircleArc(DELHI, DELHI)).toEqual([DELHI, DELHI]);
  });
});

describe('paths', () => {
  it('accumulates distance along a path', () => {
    const path: LngLat[] = [DELHI, [78.0081, 27.1767], [75.7873, 26.9124]];
    const cum = cumulativeKm(path);
    expect(cum[0]).toBe(0);
    expect(cum[2]).toBeCloseTo(haversineKm(path[0], path[1]) + haversineKm(path[1], path[2]), 9);
    expect(pathLengthKm(path)).toBeCloseTo(cum[2], 9);
    expect(pathLengthKm([DELHI])).toBe(0);
  });

  it('unwraps longitudes', () => {
    expect(unwrapPath([[170, 0], [-170, 0], [-150, 0]])).toEqual([[170, 0], [190, 0], [210, 0]]);
    expect(wrapLng(190)).toBe(-170);
    expect(wrapLng(-190)).toBe(170);
    expect(wrapLng(45)).toBe(45);
  });

  it('computes bounds', () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([DELHI, MUMBAI])).toEqual({ west: MUMBAI[0], east: DELHI[0], south: MUMBAI[1], north: DELHI[1] });
  });

  it('finds the nearest path point', () => {
    const path: LngLat[] = [[0, 0], [1, 0], [2, 0], [3, 0]];
    expect(nearestPointIndex(path, [2.1, 0.1])).toBe(2);
    expect(nearestPointIndex(path, [0.1, 0], 2)).toBe(2);
  });

  it('snaps to the inside of a segment, not only to vertices', () => {
    const path: LngLat[] = [[0, 0], [10, 0], [10, 10]];
    const snap = nearestOnPath(path, [4, 1])!;
    expect(snap.index).toBe(0);
    expect(snap.t).toBeCloseTo(0.4, 6);
    expect(snap.point[0]).toBeCloseTo(4, 6);
    expect(snap.km).toBeCloseTo(haversineKm([4, 0], [4, 1]), 6);
    expect(nearestOnPath(path, [11, 6])!.index).toBe(1);
    expect(nearestOnPath([], [0, 0])).toBeNull();
    expect(nearestOnPath([[5, 5]], [5, 6])!.km).toBeCloseTo(111.195, 2);
  });

  it('snaps across the antimeridian and can search from a later segment', () => {
    const crossing: LngLat[] = [[179, 0], [181, 0]];
    const snap = nearestOnPath(crossing, [-180, 0.01])!;
    expect(snap.t).toBeCloseTo(0.5, 6);
    expect(snap.km).toBeLessThan(2);
    const loop: LngLat[] = [[0, 0], [1, 0], [0, 0]];
    expect(nearestOnPath(loop, [0.25, 0])!.index).toBe(0);
    expect(nearestOnPath(loop, [0.25, 0], 1)!.index).toBe(1);
  });
});

describe('mercator', () => {
  it('round-trips and maps the origin to the centre', () => {
    expect(mercatorX(0)).toBe(0.5);
    expect(mercatorY(0)).toBeCloseTo(0.5, 12);
    expect(lngFromMercatorX(mercatorX(77.2))).toBeCloseTo(77.2, 9);
    expect(latFromMercatorY(mercatorY(28.6))).toBeCloseTo(28.6, 9);
  });

  it('blends positions', () => {
    const mid = mixLngLat([0, 0], [10, 0], 0.5);
    expect(mid[0]).toBeCloseTo(5, 9);
    expect(mid[1]).toBeCloseTo(0, 9);
  });
});

describe('simplifyPath', () => {
  const wiggle: LngLat[] = Array.from({ length: 400 }, (_, i) => [77 + i * 0.001, 28 + Math.sin(i / 8) * 0.0004]);

  it('removes collinear points', () => {
    const line: LngLat[] = Array.from({ length: 50 }, (_, i) => [i * 0.01, 10]);
    expect(simplifyPath(line, 0.01)).toEqual([line[0], line[49]]);
  });

  it('keeps the endpoints and never grows', () => {
    const out = simplifyPath(wiggle, 0.01);
    expect(out[0]).toEqual(wiggle[0]);
    expect(out[out.length - 1]).toEqual(wiggle[wiggle.length - 1]);
    expect(out.length).toBeLessThan(wiggle.length);
    expect(out.length).toBeGreaterThan(2);
  });

  it('keeps more detail with a tighter tolerance', () => {
    expect(simplifyPath(wiggle, 0.005).length).toBeGreaterThan(simplifyPath(wiggle, 0.03).length);
  });

  it('stays within the tolerance of the original line', () => {
    const tolerance = 0.02;
    const out = simplifyPath(wiggle, tolerance);
    for (const p of wiggle) {
      const nearest = Math.min(...out.map((q) => haversineKm(p, q)));
      expect(nearest).toBeLessThan(2);
    }
    expect(pathLengthKm(out)).toBeGreaterThan(pathLengthKm([wiggle[0], wiggle[399]]) - 1e-9);
    expect(pathLengthKm(out)).toBeLessThanOrEqual(pathLengthKm(wiggle) + 1e-9);
  });

  it('respects the point cap', () => {
    expect(simplifyPath(wiggle, 0, 25).length).toBeLessThanOrEqual(25);
    expect(simplifyPath(wiggle, 0).length).toBe(400);
  });

  it('passes short inputs through', () => {
    expect(simplifyPath([DELHI], 1)).toEqual([DELHI]);
    expect(simplifyPath([DELHI, MUMBAI], 1)).toEqual([DELHI, MUMBAI]);
  });
});
