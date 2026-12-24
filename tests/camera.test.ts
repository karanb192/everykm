import { describe, expect, it } from 'vitest';
import {
  EXPORT_SIZES,
  MAP_SCALE,
  buildTimeline,
  cameraAt,
  compileItinerary,
  fitBounds,
  hudLayout,
  mercatorX,
  mercatorY,
  sampleTimeline,
  type AspectRatio,
} from '../src/engine';
import { P, project, trip } from './fixtures';

const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe('fitBounds', () => {
  it('centres on the bounds and fits them inside the padded viewport', () => {
    const bounds = { west: 72, east: 86, south: 19, north: 29 };
    const viewport = { width: 540, height: 960 };
    const insets = { top: 150, right: 50, bottom: 300, left: 50 };
    const { center, zoom } = fitBounds(bounds, viewport, insets, 20);
    expect(center[0]).toBeCloseTo(79, 6);
    const world = 512 * 2 ** zoom;
    const w = (mercatorX(bounds.east) - mercatorX(bounds.west)) * world;
    const h = (mercatorY(bounds.south) - mercatorY(bounds.north)) * world;
    expect(w).toBeLessThanOrEqual(440 + 1e-6);
    expect(h).toBeLessThanOrEqual(510 + 1e-6);
    expect(Math.max(w / 440, h / 510)).toBeCloseTo(1, 6);
  });

  it('caps the zoom for a single point', () => {
    const p = { west: 77, east: 77, south: 28, north: 28 };
    expect(fitBounds(p, { width: 540, height: 960 }, none, 9).zoom).toBe(9);
  });
});

describe('cameraAt', () => {
  const trips = [trip([P.delhi, P.agra, P.jaipur]), trip([P.delhi, P.mumbai], 'plane'), trip([P.tokyo, P.losAngeles], 'plane')];

  it('returns finite, in-range poses for every frame, aspect and camera mode', () => {
    for (const aspect of Object.keys(EXPORT_SIZES) as AspectRatio[]) {
      for (const cameraMode of ['follow', 'overview'] as const) {
        const p = project(trips, { aspect, cameraMode, duration: 12, pitch: 45, orbit: 30 });
        const itinerary = compileItinerary(p);
        const timeline = buildTimeline(itinerary, p.settings);
        for (let i = 0; i <= 240; i++) {
          const pose = cameraAt(itinerary, sampleTimeline(timeline, itinerary, (i / 240) * 12), p.settings);
          expect(Number.isFinite(pose.center[0]) && Number.isFinite(pose.center[1])).toBe(true);
          expect(Math.abs(pose.center[1])).toBeLessThanOrEqual(85.1);
          expect(pose.zoom).toBeGreaterThanOrEqual(0.6);
          expect(pose.zoom).toBeLessThanOrEqual(15);
          expect(pose.pitch).toBeGreaterThanOrEqual(0);
          expect(pose.pitch).toBeLessThanOrEqual(45);
          expect(Math.abs(pose.bearing)).toBeLessThanOrEqual(15 + 1e-9);
        }
      }
    }
  });

  it('moves smoothly from frame to frame while following', () => {
    const p = project(trips.slice(0, 2), { duration: 20 });
    const itinerary = compileItinerary(p);
    const timeline = buildTimeline(itinerary, p.settings);
    let prev = cameraAt(itinerary, sampleTimeline(timeline, itinerary, 0), p.settings);
    for (let i = 1; i <= 1200; i++) {
      const pose = cameraAt(itinerary, sampleTimeline(timeline, itinerary, (i / 1200) * 20), p.settings);
      expect(Math.abs(pose.zoom - prev.zoom)).toBeLessThan(0.2);
      expect(Math.abs(pose.center[0] - prev.center[0])).toBeLessThan(0.6);
      expect(Math.abs(pose.center[1] - prev.center[1])).toBeLessThan(0.6);
      prev = pose;
    }
  });

  it('holds still in overview mode until the end card', () => {
    const p = project(trips.slice(0, 2), { cameraMode: 'overview', orbit: 0, duration: 20 });
    const itinerary = compileItinerary(p);
    const timeline = buildTimeline(itinerary, p.settings);
    const a = cameraAt(itinerary, sampleTimeline(timeline, itinerary, 2), p.settings);
    const b = cameraAt(itinerary, sampleTimeline(timeline, itinerary, 14), p.settings);
    expect(b.center).toEqual(a.center);
    expect(Math.abs(b.zoom - a.zoom)).toBeLessThan(0.15);
  });

  it('follows the traveller toward the destination', () => {
    const p = project([trip([P.delhi, P.mumbai], 'plane')], { duration: 20, orbit: 0 });
    const itinerary = compileItinerary(p);
    const timeline = buildTimeline(itinerary, p.settings);
    const slot = timeline.slots[0];
    const start = cameraAt(itinerary, sampleTimeline(timeline, itinerary, slot.approachEnd), p.settings);
    const end = cameraAt(itinerary, sampleTimeline(timeline, itinerary, slot.travelEnd), p.settings);
    expect(end.center[1]).toBeLessThan(start.center[1]);
    expect(end.center[0]).toBeLessThan(start.center[0]);
  });

  it('switches to the end-card padding and flattens the pitch at the end', () => {
    const p = project(trips.slice(0, 2), { duration: 20, pitch: 40 });
    const itinerary = compileItinerary(p);
    const timeline = buildTimeline(itinerary, p.settings);
    const layout = hudLayout(p.settings);
    const final = cameraAt(itinerary, sampleTimeline(timeline, itinerary, 20), p.settings);
    expect(final.padding.bottom).toBeCloseTo(layout.endInsets.bottom / MAP_SCALE, 6);
    expect(final.pitch).toBeCloseTo(22, 6);
    const mid = cameraAt(itinerary, sampleTimeline(timeline, itinerary, 8), p.settings);
    expect(mid.padding.bottom).toBeCloseTo(layout.travelInsets.bottom / MAP_SCALE, 6);
  });

  it('gives a sane default pose with no trips', () => {
    const p = project([]);
    const itinerary = compileItinerary(p);
    const pose = cameraAt(itinerary, sampleTimeline(buildTimeline(itinerary, p.settings), itinerary, 1), p.settings);
    expect(pose.zoom).toBeGreaterThan(0);
    expect(Number.isFinite(pose.center[0])).toBe(true);
  });
});

describe('hudLayout', () => {
  it('matches the export resolution for each aspect ratio and keeps cards on canvas', () => {
    for (const aspect of Object.keys(EXPORT_SIZES) as AspectRatio[]) {
      const l = hudLayout({ aspect, showCounter: true, showTripCard: true, showEndCard: true });
      expect([l.width, l.height]).toEqual([EXPORT_SIZES[aspect].width, EXPORT_SIZES[aspect].height]);
      expect(l.endCard.x).toBeGreaterThanOrEqual(0);
      expect(l.endCard.x + l.endCard.w).toBeLessThanOrEqual(l.width);
      expect(l.endCard.y + l.endCard.h).toBeLessThanOrEqual(l.height);
      expect(l.tripCardTop).toBeLessThan(l.height);
      expect(l.width - l.travelInsets.left - l.travelInsets.right).toBeGreaterThan(l.width * 0.3);
      expect(l.height - l.endInsets.top - l.endInsets.bottom).toBeGreaterThan(l.height * 0.3);
    }
    expect(EXPORT_SIZES['9:16']).toEqual({ width: 1080, height: 1920 });
    expect(EXPORT_SIZES['16:9']).toEqual({ width: 1920, height: 1080 });
    expect(EXPORT_SIZES['1:1']).toEqual({ width: 1080, height: 1080 });
  });

  it('gives the map more room when HUD elements are hidden', () => {
    const on = hudLayout({ aspect: '9:16', showCounter: true, showTripCard: true, showEndCard: true });
    const off = hudLayout({ aspect: '9:16', showCounter: false, showTripCard: false, showEndCard: false });
    expect(off.travelInsets.top).toBeLessThan(on.travelInsets.top);
    expect(off.travelInsets.bottom).toBeLessThan(on.travelInsets.bottom);
    expect(off.endInsets.bottom).toBeLessThan(on.endInsets.bottom);
  });
});
