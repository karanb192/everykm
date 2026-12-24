import { describe, expect, it } from 'vitest';
import { buildTimeline, compileItinerary, easeInOutCubic, easeInOutSine, haversineKm, sampleTimeline, smoothstep } from '../src/engine';
import { P, project, trip } from './fixtures';

const recap = project(
  [trip([P.delhi, P.agra, P.jaipur], 'car'), trip([P.delhi, P.mumbai], 'plane'), trip([P.delhi, P.kathmandu], 'plane')],
  { duration: 20, showEndCard: true },
);
const itinerary = compileItinerary(recap);
const timeline = buildTimeline(itinerary, recap.settings);
const at = (t: number) => sampleTimeline(timeline, itinerary, t);

describe('buildTimeline', () => {
  it('fills the whole duration with intro, contiguous trip slots and the end card', () => {
    expect(timeline.duration).toBe(20);
    expect(timeline.slots).toHaveLength(3);
    expect(timeline.slots[0].start).toBeCloseTo(timeline.introEnd, 9);
    expect(timeline.slots[2].end).toBeCloseTo(timeline.endStart, 9);
    for (let i = 1; i < timeline.slots.length; i++) expect(timeline.slots[i].start).toBeCloseTo(timeline.slots[i - 1].end, 9);
    for (const s of timeline.slots) {
      expect(s.start).toBeLessThan(s.approachEnd);
      expect(s.approachEnd).toBeLessThan(s.travelEnd);
      expect(s.travelEnd).toBeLessThan(s.end);
    }
    expect(timeline.endStart).toBeLessThan(timeline.duration);
  });

  it('gives longer trips more screen time, capped at double', () => {
    const lengths = timeline.slots.map((s) => s.end - s.start);
    expect(lengths[1]).toBeGreaterThan(lengths[0]);
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeLessThanOrEqual(2 + 1e-9);
  });

  it('shortens the ending when the end card is off', () => {
    const noCard = buildTimeline(itinerary, { duration: 20, showEndCard: false });
    expect(noCard.duration - noCard.endStart).toBeLessThan(timeline.duration - timeline.endStart);
  });

  it('handles an empty itinerary', () => {
    const empty = compileItinerary(project([]));
    const tl = buildTimeline(empty, { duration: 10, showEndCard: true });
    expect(tl.slots).toEqual([]);
    const state = sampleTimeline(tl, empty, 5);
    expect(state.phase).toBe('intro');
    expect(state.tripIndex).toBe(-1);
    expect(state.position).toBeNull();
    expect(state.totalKm).toBe(0);
  });
});

describe('sampleTimeline', () => {
  it('reports progress from 0 to 1 and clamps out-of-range times', () => {
    expect(at(0).progress).toBe(0);
    expect(at(10).progress).toBeCloseTo(0.5, 9);
    expect(at(20).progress).toBe(1);
    expect(at(-3).t).toBe(0);
    expect(at(99).t).toBe(20);
    expect(at(Number.NaN).t).toBe(0);
  });

  it('starts in the intro at the first stop with nothing travelled', () => {
    const s = at(0);
    expect(s.phase).toBe('intro');
    expect(s.tripIndex).toBe(-1);
    expect(s.totalKm).toBe(0);
    expect(s.position).toEqual([P.delhi.lng, P.delhi.lat]);
  });

  it('walks each trip through approach, travel and dwell', () => {
    const slot = timeline.slots[1];
    const approach = at((slot.start + slot.approachEnd) / 2);
    expect(approach.phase).toBe('approach');
    expect(approach.tripIndex).toBe(1);
    expect(approach.approach).toBeCloseTo(0.5, 6);
    expect(approach.travel).toBe(0);
    expect(approach.tripKm).toBe(0);

    const travel = at((slot.approachEnd + slot.travelEnd) / 2);
    expect(travel.phase).toBe('travel');
    expect(travel.travel).toBeCloseTo(0.5, 6);
    expect(travel.tripKm).toBeCloseTo(itinerary.trips[1].km / 2, 6);
    expect(travel.mode).toBe('plane');

    const dwell = at((slot.travelEnd + slot.end) / 2);
    expect(dwell.phase).toBe('dwell');
    expect(dwell.travel).toBe(1);
    expect(dwell.dwell).toBeCloseTo(0.5, 6);
    expect(dwell.tripKm).toBeCloseTo(itinerary.trips[1].km, 9);
    expect(haversineKm(dwell.position!, [P.mumbai.lng, P.mumbai.lat])).toBeLessThan(0.001);
  });

  it('keeps the running distance monotonic and lands on the total', () => {
    let previous = 0;
    let previousTrip = -1;
    for (let i = 0; i <= 2000; i++) {
      const s = at((i / 2000) * timeline.duration);
      expect(s.totalKm).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(s.tripIndex).toBeGreaterThanOrEqual(previousTrip);
      expect(s.totalKm).toBeLessThanOrEqual(itinerary.totalKm + 1e-9);
      previous = s.totalKm;
      previousTrip = s.tripIndex;
    }
    expect(previous).toBeCloseTo(itinerary.totalKm, 6);
  });

  it('carries completed trips into the running total', () => {
    const s = at(timeline.slots[2].start + 1e-6);
    expect(s.tripIndex).toBe(2);
    expect(s.totalKm).toBeCloseTo(itinerary.trips[0].km + itinerary.trips[1].km, 6);
  });

  it('tracks the active leg of a multi-stop trip', () => {
    const slot = timeline.slots[0];
    const t0 = itinerary.trips[0];
    const early = at(slot.approachEnd + (slot.travelEnd - slot.approachEnd) * 0.2);
    expect(early.segmentIndex).toBe(0);
    expect(early.segmentProgress).toBeGreaterThan(0);
    expect(early.segmentProgress).toBeLessThan(1);
    const late = at(slot.approachEnd + (slot.travelEnd - slot.approachEnd) * 0.9);
    expect(late.segmentIndex).toBe(1);
    expect(late.tripKm).toBeGreaterThan(t0.legs[1].startKm);
    const arrived = at(slot.travelEnd);
    expect(arrived.segmentIndex).toBe(1);
    expect(arrived.segmentProgress).toBe(1);
  });

  it('enters the end-card phase on the last trip with the full distance', () => {
    const start = at(timeline.endStart);
    expect(start.phase).toBe('end');
    expect(start.end).toBe(0);
    expect(start.tripIndex).toBe(2);
    const mid = at((timeline.endStart + timeline.duration) / 2);
    expect(mid.phase).toBe('end');
    expect(mid.end).toBeCloseTo(0.5, 6);
    expect(mid.totalKm).toBeCloseTo(itinerary.totalKm, 6);
    expect(at(timeline.duration).end).toBe(1);
  });

  it('is a pure function of time, so scrubbing is repeatable', () => {
    expect(at(7.123)).toEqual(at(7.123));
    at(19);
    expect(at(3.5)).toEqual(sampleTimeline(timeline, itinerary, 3.5));
  });

  it('moves the traveller continuously', () => {
    let previous = at(0).position!;
    for (let i = 1; i <= 1200; i++) {
      const s = at((i / 1200) * timeline.duration);
      if (s.phase === 'travel' || s.phase === 'dwell') {
        const step = haversineKm(previous, s.position!);
        if (s.travel > 0 && s.tripKm > 20) expect(step).toBeLessThan(60);
      }
      previous = s.position!;
    }
  });
});

describe('easing', () => {
  it('pins the ends and the midpoint', () => {
    for (const ease of [easeInOutSine, easeInOutCubic]) {
      expect(ease(0)).toBeCloseTo(0, 12);
      expect(ease(0.5)).toBeCloseTo(0.5, 12);
      expect(ease(1)).toBeCloseTo(1, 12);
      expect(ease(-1)).toBeCloseTo(0, 12);
      expect(ease(2)).toBeCloseTo(1, 12);
    }
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(2, 4, 1)).toBe(0);
    expect(smoothstep(2, 4, 9)).toBe(1);
    expect(smoothstep(3, 3, 3)).toBe(1);
  });
});
