import { clamp, latFromMercatorY, lerp, lngFromMercatorX, mercatorX, mercatorY, mixLngLat } from './geo';
import { positionAtKm, type CompiledItinerary, type CompiledTrip } from './itinerary';
import { hudLayout, MAP_SCALE, type Insets } from './layout';
import { easeInOutCubic, type TimelineState } from './timeline';
import type { Bounds, LngLat, Settings } from './types';

export interface Viewport {
  width: number;
  height: number;
}

export interface CameraPose {
  center: LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
  /** Screen padding in map (CSS) pixels. The centre is placed in the middle of the padded area. */
  padding: Insets;
}

const TILE_SIZE = 512;
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 15;
const FOLLOW_STRENGTH = 0.7;
const FOLLOW_TIGHTEN = 0.45;
const FOLLOW_MAX_FIT_ZOOM = 10.5;
const FOLLOW_FLOOR_ZOOM = 5.1;
const FOLLOW_MAX_TIGHTEN = 1.6;
const OVERVIEW_MAX_ZOOM = 9;

export function fitBounds(
  bounds: Bounds,
  viewport: Viewport,
  insets: Insets,
  maxZoom = OVERVIEW_MAX_ZOOM,
): { center: LngLat; zoom: number } {
  const w = Math.max(40, viewport.width - insets.left - insets.right);
  const h = Math.max(40, viewport.height - insets.top - insets.bottom);
  const x0 = mercatorX(bounds.west);
  const x1 = mercatorX(bounds.east);
  const y0 = mercatorY(bounds.north);
  const y1 = mercatorY(bounds.south);
  const dx = Math.max(x1 - x0, 1e-9);
  const dy = Math.max(y1 - y0, 1e-9);
  const zoom = Math.log2(Math.min(w / (TILE_SIZE * dx), h / (TILE_SIZE * dy)));
  return {
    center: [lngFromMercatorX((x0 + x1) / 2), latFromMercatorY((y0 + y1) / 2)],
    zoom: clamp(zoom, MIN_ZOOM, maxZoom),
  };
}

const scaleInsets = (insets: Insets, k: number): Insets => ({
  top: insets.top * k,
  right: insets.right * k,
  bottom: insets.bottom * k,
  left: insets.left * k,
});

const mixInsets = (a: Insets, b: Insets, t: number): Insets => ({
  top: lerp(a.top, b.top, t),
  right: lerp(a.right, b.right, t),
  bottom: lerp(a.bottom, b.bottom, t),
  left: lerp(a.left, b.left, t),
});

interface Framing {
  center: LngLat;
  zoom: number;
}

function followFraming(trip: CompiledTrip, km: number, viewport: Viewport, insets: Insets): Framing {
  const fit = fitBounds(trip.bounds, viewport, insets, FOLLOW_MAX_FIT_ZOOM);
  // Long trips would shrink the map to a dot if the whole route had to fit, so the zoom has a
  // floor and the camera leans harder on the traveller the more of the route falls off screen.
  const zoom = Math.max(fit.zoom + FOLLOW_TIGHTEN, Math.min(FOLLOW_FLOOR_ZOOM, fit.zoom + FOLLOW_MAX_TIGHTEN));
  const strength = clamp(FOLLOW_STRENGTH + 0.24 * (zoom - fit.zoom - FOLLOW_TIGHTEN), FOLLOW_STRENGTH, 0.96);
  const head = positionAtKm(trip, km).point;
  return { center: mixLngLat(fit.center, head, strength), zoom };
}

/** Moves `to` by whole turns so the camera pans the short way round from `from`. */
function nearestLng(from: number, to: number): number {
  return to + 360 * Math.round((from - to) / 360);
}

/** Blend between two framings with a zoom-out hump proportional to how far the camera has to travel. */
function flyBetween(a: Framing, b: Framing, s: number, viewport: Viewport): Framing {
  const target: LngLat = [nearestLng(a.center[0], b.center[0]), b.center[1]];
  const dx = mercatorX(target[0]) - mercatorX(a.center[0]);
  const dy = mercatorY(target[1]) - mercatorY(a.center[1]);
  const pixels = Math.hypot(dx, dy) * TILE_SIZE * Math.pow(2, Math.min(a.zoom, b.zoom));
  const hump = clamp(Math.log2(1 + pixels / (0.9 * Math.min(viewport.width, viewport.height))), 0, 1.8) * 0.75;
  return {
    center: mixLngLat(a.center, target, s),
    zoom: lerp(a.zoom, b.zoom, s) - hump * Math.sin(Math.PI * s),
  };
}

/** Camera for the frame described by `state`. Pure, so scrubbing and frame-stepped export agree exactly. */
export function cameraAt(
  itinerary: CompiledItinerary,
  state: TimelineState,
  settings: Settings,
): CameraPose {
  const layout = hudLayout(settings);
  const viewport: Viewport = { width: layout.width / MAP_SCALE, height: layout.height / MAP_SCALE };
  const travelInsets = scaleInsets(layout.travelInsets, 1 / MAP_SCALE);
  const endInsets = scaleInsets(layout.endInsets, 1 / MAP_SCALE);
  const pitch = clamp(settings.pitch, 0, 75);
  // A tilted camera sees more ground toward the horizon and less in front, so back off a little.
  const pitchZoom = -(pitch / 60) * 0.45;
  const bearing = settings.orbit * (state.progress - 0.5);
  const finish = (f: Framing, padding: Insets, pitchNow = pitch): CameraPose => ({
    center: f.center,
    zoom: clamp(f.zoom + pitchZoom + settings.zoomOffset, MIN_ZOOM, MAX_ZOOM),
    pitch: pitchNow,
    bearing,
    padding,
  });

  if (!itinerary.bounds || itinerary.trips.length === 0) {
    return finish({ center: [78, 22], zoom: 2.4 }, travelInsets);
  }

  const overview = fitBounds(itinerary.bounds, viewport, travelInsets);
  const endFraming = fitBounds(itinerary.bounds, viewport, endInsets);
  const follow = settings.cameraMode === 'follow';
  const overviewNow: Framing = { center: overview.center, zoom: overview.zoom + 0.14 * state.progress };

  const travelFraming = (): Framing => {
    if (!follow) return overviewNow;
    const opening: Framing = { center: overview.center, zoom: overview.zoom - 0.35 };
    if (state.tripIndex < 0) return opening;
    const trip = itinerary.trips[state.tripIndex];
    if (state.phase === 'approach') {
      const previous = state.tripIndex > 0 ? itinerary.trips[state.tripIndex - 1] : null;
      const from = previous ? followFraming(previous, previous.km, viewport, travelInsets) : opening;
      const to = followFraming(trip, 0, viewport, travelInsets);
      return flyBetween(from, to, easeInOutCubic(state.approach), viewport);
    }
    return followFraming(trip, state.tripKm, viewport, travelInsets);
  };

  if (state.phase !== 'end') return finish(travelFraming(), travelInsets);

  const s = easeInOutCubic(clamp(state.end / 0.55, 0, 1));
  const last = itinerary.trips[itinerary.trips.length - 1];
  const from: Framing = follow ? followFraming(last, last.km, viewport, travelInsets) : overviewNow;
  const framing = flyBetween(from, endFraming, s, viewport);
  return finish(framing, mixInsets(travelInsets, endInsets, s), lerp(pitch, pitch * 0.55, s));
}
