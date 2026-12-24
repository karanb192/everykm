import { clamp } from './geo';
import { positionAtKm, type CompiledItinerary } from './itinerary';
import type { LngLat, Settings, TransportMode } from './types';

export type Phase = 'intro' | 'approach' | 'travel' | 'dwell' | 'end';

export interface TripSlot {
  start: number;
  approachEnd: number;
  travelEnd: number;
  end: number;
}

export interface Timeline {
  duration: number;
  introEnd: number;
  endStart: number;
  slots: TripSlot[];
}

export interface TimelineState {
  t: number;
  /** 0..1 across the whole video. */
  progress: number;
  phase: Phase;
  /** Active trip, -1 during the intro or when there are no trips. Stays on the last trip during the end phase. */
  tripIndex: number;
  tripCount: number;
  /** 0..1 within each sub-phase of the active trip. `travel` is eased. */
  approach: number;
  travel: number;
  dwell: number;
  /** 0..1 across the end-card phase. */
  end: number;
  /** Active leg of the active trip and how far along it the traveller is. */
  segmentIndex: number;
  segmentProgress: number;
  /** Distance covered in the active trip, and the running total across all trips. */
  tripKm: number;
  totalKm: number;
  position: LngLat | null;
  pathIndex: number;
  pathFrac: number;
  mode: TransportMode | null;
}

const APPROACH_SHARE = 0.16;
const TRAVEL_SHARE = 0.66;

export function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * clamp(t, 0, 1)) - 1) / 2;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Lays the trips out on a time axis. Longer trips get more screen time (up to twice the shortest),
 * and each trip is split into approach (camera arrives), travel and dwell (arrival beat).
 */
export function buildTimeline(itinerary: CompiledItinerary, settings: Pick<Settings, 'duration' | 'showEndCard'>): Timeline {
  const duration = Math.max(1, settings.duration);
  const count = itinerary.trips.length;
  if (count === 0) return { duration, introEnd: duration, endStart: duration, slots: [] };
  const introLength = Math.min(0.9, duration * 0.05);
  const endLength = settings.showEndCard ? clamp(duration * 0.17, Math.min(2.4, duration * 0.3), 5) : Math.min(1.2, duration * 0.08);
  const introEnd = introLength;
  const endStart = duration - endLength;
  const maxKm = Math.max(...itinerary.trips.map((t) => t.km), 0);
  const weights = itinerary.trips.map((t) => 1 + (maxKm > 0 ? t.km / maxKm : 0));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const slots: TripSlot[] = [];
  let cursor = introEnd;
  for (let i = 0; i < count; i++) {
    const length = ((endStart - introEnd) * weights[i]) / weightSum;
    const start = cursor;
    const end = i === count - 1 ? endStart : start + length;
    slots.push({
      start,
      approachEnd: start + length * APPROACH_SHARE,
      travelEnd: start + length * (APPROACH_SHARE + TRAVEL_SHARE),
      end,
    });
    cursor = end;
  }
  return { duration, introEnd, endStart, slots };
}

function slotIndexAt(slots: TripSlot[], t: number): number {
  let lo = 0;
  let hi = slots.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t < slots[mid].end) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

const span = (t: number, from: number, to: number): number => (to > from ? clamp((t - from) / (to - from), 0, 1) : 1);

/** Everything the renderer needs to draw the frame at time `t` (seconds). Pure and seekable. */
export function sampleTimeline(timeline: Timeline, itinerary: CompiledItinerary, time: number): TimelineState {
  const t = clamp(Number.isFinite(time) ? time : 0, 0, timeline.duration);
  const tripCount = itinerary.trips.length;
  const state: TimelineState = {
    t,
    progress: timeline.duration > 0 ? t / timeline.duration : 0,
    phase: 'intro',
    tripIndex: -1,
    tripCount,
    approach: 0,
    travel: 0,
    dwell: 0,
    end: 0,
    segmentIndex: 0,
    segmentProgress: 0,
    tripKm: 0,
    totalKm: 0,
    position: null,
    pathIndex: 0,
    pathFrac: 0,
    mode: null,
  };
  if (tripCount === 0 || t < timeline.introEnd) {
    if (tripCount > 0) {
      state.position = itinerary.trips[0].points[0];
      state.mode = itinerary.trips[0].legs[0]?.mode ?? null;
    }
    return state;
  }

  const inEnd = t >= timeline.endStart;
  const index = inEnd ? tripCount - 1 : slotIndexAt(timeline.slots, t);
  const slot = timeline.slots[index];
  const trip = itinerary.trips[index];
  state.tripIndex = index;
  if (inEnd) {
    state.phase = 'end';
    state.approach = 1;
    state.travel = 1;
    state.dwell = 1;
    state.end = span(t, timeline.endStart, timeline.duration);
  } else if (t < slot.approachEnd) {
    state.phase = 'approach';
    state.approach = span(t, slot.start, slot.approachEnd);
  } else if (t < slot.travelEnd) {
    state.phase = 'travel';
    state.approach = 1;
    state.travel = easeInOutSine(span(t, slot.approachEnd, slot.travelEnd));
  } else {
    state.phase = 'dwell';
    state.approach = 1;
    state.travel = 1;
    state.dwell = span(t, slot.travelEnd, slot.end);
  }

  state.tripKm = trip.km * state.travel;
  let done = 0;
  for (let i = 0; i < index; i++) done += itinerary.trips[i].km;
  state.totalKm = done + state.tripKm;

  let seg = 0;
  for (let i = 0; i < trip.legs.length; i++) {
    if (state.tripKm >= trip.legs[i].startKm) seg = i;
  }
  if (state.travel >= 1) seg = Math.max(0, trip.legs.length - 1);
  const leg = trip.legs[seg];
  state.segmentIndex = seg;
  state.segmentProgress = leg && leg.km > 0 ? clamp((state.tripKm - leg.startKm) / leg.km, 0, 1) : state.travel >= 1 ? 1 : 0;
  state.mode = leg?.mode ?? trip.trip.mode;

  const pos = positionAtKm(trip, state.tripKm);
  state.position = pos.point;
  state.pathIndex = pos.index;
  state.pathFrac = pos.frac;
  return state;
}
