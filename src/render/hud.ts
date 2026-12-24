import {
  clamp,
  easeOutCubic,
  formatDistance,
  placeKey,
  positionAtKm,
  rgba,
  smoothstep,
  type CompiledItinerary,
  type CompiledTrip,
  type HudLayout,
  type LngLat,
  type Rect,
  type Settings,
  type StatKey,
  type TimelineState,
} from '../engine';
import type { AssetStore } from './assets';
import type { HudTheme } from './mapStyles';
import { drawMarker, MARKER_SIZE } from './vehicles';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface HudFrame {
  ctx: Ctx;
  /** Backing-store pixels per design pixel (1 when exporting). */
  scale: number;
  /** Wipe the canvas first. Off for export, where the HUD is painted over the map. */
  clear: boolean;
  settings: Settings;
  itinerary: CompiledItinerary;
  state: TimelineState;
  layout: HudLayout;
  theme: HudTheme;
  credit: string;
  /** Projects to design pixels. Null when the point is behind the camera or the globe. */
  projectPoint: (lng: number, lat: number) => ScreenPoint | null;
  /** Camera longitude, used to pick the nearest world copy of each trip on a flat map. */
  centerLng: number;
  globe: boolean;
  assets: AssetStore;
  countryName: (code: string) => string;
  /** Canvases blurred under the glass end card, back to front, each covering the full frame. */
  glassSources: CanvasImageSource[];
}

const FONT_STACK = '"Inter Variable", "Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const font = (weight: number, size: number): string => `${weight} ${size}px ${FONT_STACK}`;

const CARD_FILL = 'rgba(12, 14, 19, 0.76)';
const PILL_FILL = 'rgba(13, 15, 20, 0.82)';
const WHITE = '#ffffff';

const widthCache = new Map<string, number>();

/** Call when web fonts finish loading, since cached widths were measured with the fallback font. */
export function clearTextCache(): void {
  widthCache.clear();
}

function setSpacing(ctx: Ctx, px: number): void {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`;
}

function measure(ctx: Ctx, text: string, spacing = 0): number {
  const key = `${ctx.font}|${spacing}|${text}`;
  const cached = widthCache.get(key);
  if (cached !== undefined) return cached;
  setSpacing(ctx, spacing);
  const width = ctx.measureText(text).width;
  setSpacing(ctx, 0);
  if (widthCache.size > 4000) widthCache.clear();
  widthCache.set(key, width);
  return width;
}

function fillText(ctx: Ctx, text: string, x: number, y: number, spacing = 0): void {
  setSpacing(ctx, spacing);
  ctx.fillText(text, x, y);
  setSpacing(ctx, 0);
}

/** Largest font size in [minSize, size] at which `text` fits `maxWidth`. Leaves that font set. */
function fitFont(ctx: Ctx, text: string, weight: number, size: number, maxWidth: number, minSize: number, spacing = 0): number {
  let s = size;
  ctx.font = font(weight, s);
  while (s > minSize && measure(ctx, text, spacing) > maxWidth) {
    s = Math.max(minSize, s - 2);
    ctx.font = font(weight, s);
  }
  return s;
}

function ellipsize(ctx: Ctx, text: string, maxWidth: number, spacing = 0): string {
  if (measure(ctx, text, spacing) <= maxWidth) return text;
  let cut = text.length;
  while (cut > 1 && measure(ctx, `${text.slice(0, cut).trimEnd()}…`, spacing) > maxWidth) cut--;
  return `${text.slice(0, cut).trimEnd()}…`;
}

/** Digits are drawn in equal-width cells so a running counter does not jitter. */
function digitCell(ctx: Ctx): number {
  const key = `${ctx.font}|cell`;
  const cached = widthCache.get(key);
  if (cached !== undefined) return cached;
  let cell = 0;
  for (let d = 0; d <= 9; d++) cell = Math.max(cell, ctx.measureText(String(d)).width);
  widthCache.set(key, cell);
  return cell;
}

function numberWidth(ctx: Ctx, text: string): number {
  const cell = digitCell(ctx);
  let width = 0;
  for (const ch of text) width += ch >= '0' && ch <= '9' ? cell : measure(ctx, ch);
  return width;
}

function drawNumber(ctx: Ctx, text: string, x: number, y: number): number {
  const cell = digitCell(ctx);
  const align = ctx.textAlign;
  let cursor = x;
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') {
      ctx.textAlign = 'center';
      ctx.fillText(ch, cursor + cell / 2, y);
      cursor += cell;
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(ch, cursor, y);
      cursor += measure(ctx, ch);
    }
  }
  ctx.textAlign = align;
  return cursor - x;
}

function shadow(ctx: Ctx, f: HudFrame, blur: number, color = f.theme.textShadow): void {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * f.scale;
  ctx.shadowOffsetY = (f.theme.dark ? 3 : 0) * f.scale;
}

function noShadow(ctx: Ctx): void {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function roundedRect(ctx: Ctx, r: Rect, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, radius);
}

const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// --- routes ---------------------------------------------------------------------------------

function tripShift(f: HudFrame, trip: CompiledTrip): number {
  if (f.globe) return 0;
  const mid = (trip.bounds.west + trip.bounds.east) / 2;
  return 360 * Math.round((f.centerLng - mid) / 360);
}

/** Finds where a segment crosses from visible to hidden, so lines end cleanly at the horizon. */
function refineEdge(f: HudFrame, visible: LngLat, hidden: LngLat): ScreenPoint | null {
  let a = visible;
  let b = hidden;
  let best: ScreenPoint | null = null;
  for (let i = 0; i < 7; i++) {
    const mid: LngLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const s = f.projectPoint(mid[0], mid[1]);
    if (s) {
      best = s;
      a = mid;
    } else {
      b = mid;
    }
  }
  return best;
}

function projectLine(f: HudFrame, points: LngLat[], count: number, tail: LngLat | null, shift: number): ScreenPoint[][] {
  const runs: ScreenPoint[][] = [];
  let run: ScreenPoint[] = [];
  let prev: LngLat | null = null;
  let prevVisible = false;
  const total = count + (tail ? 1 : 0);
  for (let i = 0; i < total; i++) {
    const src = i < count ? points[i] : tail!;
    const p: LngLat = [src[0] + shift, src[1]];
    const s = f.projectPoint(p[0], p[1]);
    if (s) {
      if (prev && !prevVisible) {
        const edge = refineEdge(f, p, prev);
        if (edge) run.push(edge);
      }
      run.push(s);
    } else if (prev && prevVisible) {
      const edge = refineEdge(f, prev, p);
      if (edge) run.push(edge);
      if (run.length > 1) runs.push(run);
      run = [];
    }
    prev = p;
    prevVisible = !!s;
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

function toPath(runs: ScreenPoint[][]): Path2D {
  const path = new Path2D();
  for (const run of runs) {
    path.moveTo(run[0].x, run[0].y);
    for (let i = 1; i < run.length; i++) path.lineTo(run[i].x, run[i].y);
  }
  return path;
}

const HALO: Array<[width: number, alpha: number]> = [
  [6.4, 0.045],
  [4.4, 0.075],
  [3.0, 0.12],
  [2.0, 0.2],
];

/** `emphasis` 0 = a finished trip resting in the background, 1 = the trip being drawn. */
function strokeRoute(f: HudFrame, path: Path2D, color: string, emphasis: number): void {
  const { ctx, settings, theme } = f;
  const width = settings.lineWidth * (0.58 + 0.42 * emphasis) * 2;
  const glow = settings.glow * (0.3 + 0.7 * emphasis);
  if (glow > 0.01) {
    ctx.save();
    if (theme.additiveGlow) ctx.globalCompositeOperation = 'lighter';
    for (const [w, a] of HALO) {
      ctx.lineWidth = width * (1 + (w - 1) * (0.45 + 0.75 * settings.glow));
      ctx.strokeStyle = rgba(color, a * glow * (theme.additiveGlow ? 1.5 : 1.9));
      ctx.stroke(path);
    }
    ctx.restore();
  }
  ctx.lineWidth = width + 3;
  ctx.strokeStyle = theme.casing;
  ctx.stroke(path);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke(path);
  if (emphasis > 0.05 && settings.glow > 0.15) {
    ctx.lineWidth = Math.max(1.5, width * 0.34);
    ctx.strokeStyle = `rgba(255,255,255,${(0.62 * emphasis * Math.min(1, settings.glow * 1.4)).toFixed(3)})`;
    ctx.stroke(path);
  }
}

interface StopDot {
  point: ScreenPoint;
  alpha: number;
}

function drawRoutes(f: HudFrame, endGlow: number): StopDot[] {
  const { state, itinerary } = f;
  const dots: StopDot[] = [];
  if (state.tripIndex < 0) return dots;
  const drawTrip = (trip: CompiledTrip, active: boolean) => {
    const shift = tripShift(f, trip);
    // While the camera is still arriving nothing is drawn yet, only the start dot.
    if (!active || state.travel > 0) {
      const full = !active || state.travel >= 1;
      const runs = projectLine(f, trip.points, full ? trip.points.length : state.pathIndex + 1, full ? null : state.position, shift);
      if (runs.length) strokeRoute(f, toPath(runs), trip.color, active ? 1 : endGlow);
    }
    trip.stopIndex.forEach((pointIndex, k) => {
      let alpha = 1;
      if (active) {
        if (k === 0) alpha = state.phase === 'approach' ? smoothstep(0, 0.5, state.approach) : 1;
        else alpha = state.tripKm >= trip.stopKm[k] - 1e-6 ? 1 : 0;
      }
      if (alpha <= 0) return;
      const p = trip.points[pointIndex];
      const s = f.projectPoint(p[0] + shift, p[1]);
      if (s) dots.push({ point: s, alpha });
    });
  };
  for (let i = 0; i < state.tripIndex; i++) drawTrip(itinerary.trips[i], false);
  drawTrip(itinerary.trips[state.tripIndex], state.phase !== 'end');
  return dots;
}

function drawDots(f: HudFrame, dots: StopDot[]): void {
  const { ctx, settings } = f;
  const r = Math.max(8, settings.lineWidth * 1.9);
  for (const dot of dots) {
    ctx.globalAlpha = dot.alpha;
    ctx.beginPath();
    ctx.arc(dot.point.x, dot.point.y, r + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(dot.point.x, dot.point.y, r, 0, Math.PI * 2);
    ctx.fillStyle = WHITE;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// --- traveller ------------------------------------------------------------------------------

interface MarkerInfo {
  point: ScreenPoint;
  size: number;
}

function drawTraveller(f: HudFrame): MarkerInfo | null {
  const { ctx, state, itinerary, settings } = f;
  if (state.tripIndex < 0 || state.phase === 'end' || state.phase === 'intro' || !state.position) return null;
  const trip = itinerary.trips[state.tripIndex];
  const shift = tripShift(f, trip);
  const here = f.projectPoint(state.position[0] + shift, state.position[1]);
  if (!here) return null;

  let alpha = 1;
  if (state.phase === 'approach') alpha = smoothstep(0.35, 0.9, state.approach);
  if (state.phase === 'dwell') alpha = 1 - smoothstep(0.5, 0.95, state.dwell);

  const mode = settings.marker === 'avatar' ? 'avatar' : (state.mode ?? trip.trip.mode);
  const step = Math.max(trip.km * 0.012, 0.2);
  const behind = positionAtKm(trip, state.tripKm - step).point;
  const ahead = positionAtKm(trip, state.tripKm + step).point;
  const a = f.projectPoint(behind[0] + shift, behind[1]) ?? here;
  const b = f.projectPoint(ahead[0] + shift, ahead[1]) ?? here;
  const heading = Math.hypot(b.x - a.x, b.y - a.y) > 0.5 ? Math.atan2(b.y - a.y, b.x - a.x) : -Math.PI / 2;
  const size = MARKER_SIZE[mode] * (0.85 + 0.15 * easeOutCubic(alpha));

  if (state.phase === 'dwell') {
    const fade = 1 - smoothstep(0.7, 1, state.dwell);
    const pulse = (state.dwell * 2) % 1;
    ctx.lineWidth = 4;
    ctx.strokeStyle = `rgba(255,255,255,${(0.85 * (1 - pulse) * fade).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(here.x, here.y, 18 + 62 * easeOutCubic(pulse), 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = `rgba(255,255,255,${(0.9 * fade * smoothstep(0, 0.2, state.dwell)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(here.x, here.y, 34, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawMarker(ctx, {
    mode,
    x: here.x,
    y: here.y,
    heading,
    size,
    color: trip.color,
    alpha,
    pixelScale: f.scale,
    avatar: f.assets.avatar(),
  });
  return { point: here, size };
}

// --- labels ---------------------------------------------------------------------------------

interface LabelRequest {
  name: string;
  code?: string;
  anchor: ScreenPoint;
  alpha: number;
  priority: number;
  /** Place the label even when every candidate position collides. */
  force: boolean;
}

const PILL_HEIGHT = 56;
const PILL_PAD = 18;
const FLAG_W = 38;
const FLAG_H = 28.5;

function collectLabels(f: HudFrame): LabelRequest[] {
  const { state, itinerary, settings } = f;
  if (!settings.showLabels || state.tripIndex < 0) return [];
  const requests = new Map<string, LabelRequest>();
  const add = (trip: CompiledTrip, k: number, alpha: number, priority: number, force: boolean) => {
    if (alpha <= 0.01) return;
    const stop = trip.trip.stops[k];
    const key = placeKey(stop);
    const existing = requests.get(key);
    if (existing && existing.alpha >= alpha) return;
    const p = trip.points[trip.stopIndex[k]];
    const s = f.projectPoint(p[0] + tripShift(f, trip), p[1]);
    if (!s) return;
    requests.set(key, { name: stop.name, code: settings.showFlags ? stop.countryCode : undefined, anchor: s, alpha, priority, force });
  };

  const trip = itinerary.trips[state.tripIndex];
  const last = trip.trip.stops.length - 1;
  const previous = state.tripIndex > 0 ? itinerary.trips[state.tripIndex - 1] : null;
  const next = itinerary.trips[state.tripIndex + 1] ?? null;
  const inEnd = state.phase === 'end';
  const leaving = state.phase === 'dwell' && next ? 1 - smoothstep(0.72, 1, state.dwell) : 1;

  trip.trip.stops.forEach((stop, k) => {
    let alpha: number;
    if (k === 0) {
      const carried = previous?.trip.stops.some((s) => placeKey(s) === placeKey(stop)) ?? false;
      alpha = state.phase === 'approach' && !carried ? smoothstep(0, 0.6, state.approach) : 1;
    } else {
      const lead = Math.max(trip.km * 0.08, 1e-6);
      alpha = smoothstep(trip.stopKm[k] - lead, trip.stopKm[k], state.tripKm);
    }
    const staysForNext = next ? placeKey(next.trip.stops[0]) === placeKey(stop) : false;
    if (!staysForNext) alpha *= leaving;
    add(trip, k, alpha, k === last ? 1000 : k === 0 ? 900 : 800 - k, k === last || k === 0);
  });

  if (inEnd) {
    const reveal = smoothstep(0.12, 0.5, state.end);
    const homeKey = itinerary.home ? placeKey(itinerary.home) : '';
    itinerary.trips.forEach((t, ti) => {
      t.trip.stops.forEach((stop, k) => {
        const isEnd = k === 0 || k === t.trip.stops.length - 1;
        const priority = placeKey(stop) === homeKey ? 700 : isEnd ? 600 - ti : 300 - ti - k * 0.1;
        add(t, k, reveal, priority, false);
      });
    });
  }
  return [...requests.values()].sort((a, b) => b.priority - a.priority);
}

function drawLabels(f: HudFrame, reserved: Rect[]): void {
  const { ctx, layout, settings } = f;
  const requests = collectLabels(f);
  if (requests.length === 0) return;
  const placed: Rect[] = [...reserved];
  const gap = Math.max(8, settings.lineWidth * 1.9) + 14;
  ctx.font = font(700, 31);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const req of requests) {
    const { x, y } = req.anchor;
    if (x < -60 || y < -60 || x > layout.width + 60 || y > layout.height + 60) continue;
    const flag = f.assets.flag(req.code);
    const textW = measure(ctx, req.name);
    const w = PILL_PAD * 2 + textW + (req.code ? FLAG_W + 12 : 0);
    const candidates: Rect[] = [
      { x: x + gap, y: y - PILL_HEIGHT / 2, w, h: PILL_HEIGHT },
      { x: x - gap - w, y: y - PILL_HEIGHT / 2, w, h: PILL_HEIGHT },
      { x: x - w / 2, y: y - gap - PILL_HEIGHT, w, h: PILL_HEIGHT },
      { x: x - w / 2, y: y + gap, w, h: PILL_HEIGHT },
    ];
    const inFrame = (r: Rect) => r.x >= 16 && r.y >= 16 && r.x + r.w <= layout.width - 16 && r.y + r.h <= layout.height - 16;
    let rect = candidates.find((r) => inFrame(r) && !placed.some((p) => intersects(r, p)));
    // The active trip's own stops may overlap another label, but never a HUD card.
    if (!rect && req.force) rect = candidates.find((r) => inFrame(r) && !reserved.some((p) => intersects(r, p)));
    if (!rect) continue;
    placed.push(rect);

    ctx.globalAlpha = req.alpha;
    shadow(ctx, f, 14, 'rgba(0,0,0,0.35)');
    roundedRect(ctx, rect, 14);
    ctx.fillStyle = PILL_FILL;
    ctx.fill();
    noShadow(ctx);
    let tx = rect.x + PILL_PAD;
    if (req.code) {
      const fy = rect.y + (PILL_HEIGHT - FLAG_H) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(tx, fy, FLAG_W, FLAG_H, 5);
      ctx.clip();
      if (flag) ctx.drawImage(flag, tx, fy, FLAG_W, FLAG_H);
      else {
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(tx, fy, FLAG_W, FLAG_H);
      }
      ctx.restore();
      tx += FLAG_W + 12;
    }
    ctx.fillStyle = WHITE;
    ctx.fillText(req.name, tx, rect.y + PILL_HEIGHT / 2 + 2);
  }
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'alphabetic';
}

// --- HUD text -------------------------------------------------------------------------------

function drawScrims(f: HudFrame, endTitle: number): void {
  const { ctx, layout, settings, state, theme } = f;
  const [r, g, b] = theme.scrim;
  const band = (from: number, to: number, alpha: number) => {
    const gradient = ctx.createLinearGradient(0, from, 0, to);
    gradient.addColorStop(0, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
    gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, Math.min(from, to), layout.width, Math.abs(to - from));
  };
  const topAlpha = Math.max(settings.showCounter && state.phase !== 'end' ? 1 : 0, endTitle, settings.showCounter ? 1 - state.end * 3 : 0);
  if (topAlpha > 0.01) band(0, layout.counterLabelY + 190, theme.scrimAlpha * clamp(topAlpha, 0, 1));
  if (!theme.dark) return;
  const bottomAlpha = state.phase === 'end' ? (settings.showEndCard ? 1 : 0) : settings.showTripCard ? 1 : 0.5;
  if (bottomAlpha > 0.01) band(layout.height, layout.height * 0.58, theme.scrimAlpha * 0.95 * bottomAlpha);
}

function drawCounter(f: HudFrame): Rect | null {
  const { ctx, layout, settings, state, theme } = f;
  if (!settings.showCounter) return null;
  const alpha = state.phase === 'end' && settings.showEndCard ? 1 - smoothstep(0, 0.1, state.end) : 1;
  if (alpha <= 0.01) return null;
  const value = formatDistance(state.totalKm, settings.unit);
  const cx = layout.width / 2;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = theme.text;
  shadow(ctx, f, 26);
  ctx.textAlign = 'left';
  ctx.font = font(800, 104);
  const numberW = numberWidth(ctx, value);
  ctx.font = font(800, 70);
  const unitW = measure(ctx, settings.unit);
  const total = numberW + 18 + unitW;
  ctx.font = font(800, 104);
  drawNumber(ctx, value, cx - total / 2, layout.counterY);
  ctx.font = font(800, 70);
  ctx.fillText(settings.unit, cx - total / 2 + numberW + 18, layout.counterY);
  const label = settings.year.trim() ? `TRAVELLED IN ${settings.year.trim().toUpperCase()}` : 'TRAVELLED';
  ctx.font = font(600, 27);
  ctx.textAlign = 'center';
  ctx.fillStyle = theme.subtext;
  shadow(ctx, f, 14);
  fillText(ctx, label, cx + 1.5, layout.counterLabelY, 3);
  noShadow(ctx);
  ctx.globalAlpha = 1;
  return { x: cx - total / 2 - 30, y: layout.counterY - 110, w: total + 60, h: layout.counterLabelY - layout.counterY + 140 };
}

function drawTripCard(f: HudFrame): Rect | null {
  const { ctx, layout, settings, state, itinerary } = f;
  if (!settings.showTripCard || state.tripIndex < 0 || state.phase === 'end') return null;
  const trip = itinerary.trips[state.tripIndex];
  let alpha = 1;
  if (state.phase === 'approach') alpha = smoothstep(0, 0.4, state.approach);
  if (state.phase === 'dwell') alpha = 1 - smoothstep(0.84, 1, state.dwell);
  if (alpha <= 0.01) return null;

  const maxInner = layout.tripCardMaxWidth - 108;
  const kicker = `TRIP ${trip.index + 1} OF ${itinerary.trips.length}`;
  const title = trip.title.toUpperCase();
  const km = `+${formatDistance(state.tripKm, settings.unit)} ${settings.unit}`;
  const route = trip.routeLabel.toUpperCase();
  const showRoute = route !== title && trip.trip.stops.length <= 6;

  ctx.font = font(700, 27);
  const kickerW = measure(ctx, kicker, 2.5);
  const titleSize = fitFont(ctx, title, 800, 56, maxInner, 36);
  const titleText = ellipsize(ctx, title, maxInner);
  const titleW = measure(ctx, titleText);
  ctx.font = font(600, 37);
  const kmW = numberWidth(ctx, km);
  ctx.font = font(500, 24);
  const routeText = showRoute ? ellipsize(ctx, route, maxInner, 1) : '';
  const routeW = showRoute ? measure(ctx, routeText, 1) : 0;

  const w = clamp(Math.max(kickerW, titleW, kmW, routeW) + 108, 480, layout.tripCardMaxWidth);
  const h = showRoute ? 262 : 220;
  const rect: Rect = { x: (layout.width - w) / 2, y: layout.tripCardTop + (1 - alpha) * 26, w, h };
  const cx = layout.width / 2;

  ctx.globalAlpha = alpha;
  shadow(ctx, f, 40, 'rgba(0,0,0,0.45)');
  roundedRect(ctx, rect, 30);
  ctx.fillStyle = CARD_FILL;
  ctx.fill();
  noShadow(ctx);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = font(700, 27);
  ctx.fillStyle = trip.color;
  fillText(ctx, kicker, cx + 1.25, rect.y + 58, 2.5);
  ctx.font = font(800, titleSize);
  ctx.fillStyle = WHITE;
  ctx.fillText(titleText, cx, rect.y + 58 + 22 + titleSize * 0.74);
  ctx.font = font(600, 37);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.textAlign = 'left';
  drawNumber(ctx, km, cx - kmW / 2, rect.y + 182);
  if (showRoute) {
    ctx.textAlign = 'center';
    ctx.font = font(500, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.58)';
    fillText(ctx, routeText, cx + 0.5, rect.y + 226, 1);
  }
  ctx.globalAlpha = 1;
  return rect;
}

function drawFloatingKm(f: HudFrame, marker: MarkerInfo | null): void {
  const { ctx, settings, state, theme } = f;
  if (settings.showTripCard || !marker || (state.phase !== 'travel' && state.phase !== 'dwell')) return;
  let alpha = smoothstep(0.03, 0.14, state.travel);
  if (state.phase === 'dwell') alpha *= 1 - smoothstep(0.75, 1, state.dwell);
  if (alpha <= 0.01) return;
  const value = `+${formatDistance(state.tripKm, settings.unit)}`;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = theme.text;
  shadow(ctx, f, 16);
  ctx.textAlign = 'left';
  ctx.font = font(800, 42);
  const numberW = numberWidth(ctx, value);
  ctx.font = font(700, 26);
  const unitW = measure(ctx, settings.unit);
  const x = marker.point.x - (numberW + 8 + unitW) / 2;
  const y = marker.point.y + marker.size * 0.5 + 58;
  ctx.font = font(800, 42);
  drawNumber(ctx, value, x, y);
  ctx.font = font(700, 26);
  ctx.fillText(settings.unit, x + numberW + 8, y);
  noShadow(ctx);
  ctx.globalAlpha = 1;
}

function drawCountryReveal(f: HudFrame): void {
  const { ctx, layout, settings, state, itinerary, theme } = f;
  if (!settings.showCountryReveal || state.tripIndex < 0) return;
  if (state.phase !== 'travel' && state.phase !== 'dwell') return;
  const trip = itinerary.trips[state.tripIndex];
  const span = Math.max(trip.km, 1e-6);
  // Each first visit is announced around the moment the traveller gets there, so a trip through
  // several new countries names every one of them in turn.
  let code = '';
  let alpha = 0;
  for (const event of trip.countryEvents) {
    const arrival = event.km >= trip.km - 1e-6;
    const start = event.km <= 1e-6 ? 0.14 * span : event.km - (arrival ? 0.25 : 0.12) * span;
    let a = smoothstep(start, start + 0.1 * span, state.tripKm);
    if (arrival) {
      if (state.phase === 'dwell') a *= 1 - smoothstep(0.7, 1, state.dwell);
    } else {
      a *= 1 - smoothstep(start + 0.34 * span, start + 0.44 * span, state.tripKm);
    }
    if (a > 0.01 && a >= alpha) {
      alpha = a;
      code = event.code;
    }
  }
  if (!code) return;
  const name = f.countryName(code);
  const flag = settings.showFlags ? f.assets.flag(code) : null;
  ctx.font = font(800, 70);
  const textW = measure(ctx, name);
  const flagW = flag ? 84 : 0;
  const total = textW + (flag ? flagW + 24 : 0);
  const x = layout.width / 2 - total / 2;
  const y = layout.countryRevealY + (1 - alpha) * 18;
  ctx.globalAlpha = alpha;
  if (flag) {
    ctx.save();
    shadow(ctx, f, 18, 'rgba(0,0,0,0.4)');
    ctx.beginPath();
    ctx.roundRect(x, y - 55, flagW, 63, 9);
    ctx.fillStyle = '#000';
    ctx.fill();
    noShadow(ctx);
    ctx.clip();
    ctx.drawImage(flag, x, y - 55, flagW, 63);
    ctx.restore();
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.text;
  shadow(ctx, f, 22);
  ctx.fillText(name, x + (flag ? flagW + 24 : 0), y);
  noShadow(ctx);
  ctx.globalAlpha = 1;
}

// --- end card -------------------------------------------------------------------------------

function statLabel(key: StatKey, value: number, itinerary: CompiledItinerary): string {
  if (key === 'trips') return value === 1 ? 'TRIP' : 'TRIPS';
  if (key === 'places') return value === 1 ? 'PLACE' : 'PLACES';
  if (key === 'countries') return value === 1 ? 'COUNTRY' : 'COUNTRIES';
  const onlyIndia = itinerary.stats.countryCodes.length === 1 && itinerary.stats.countryCodes[0] === 'IN';
  return onlyIndia ? 'STATES & UTs' : value === 1 ? 'REGION' : 'REGIONS';
}

function drawGlass(f: HudFrame, rect: Rect, radius: number): void {
  const { ctx, layout } = f;
  ctx.save();
  roundedRect(ctx, rect, radius);
  ctx.clip();
  const canBlur = 'filter' in ctx && f.glassSources.length > 0;
  if (canBlur) {
    ctx.filter = `blur(${Math.round(30 * f.scale)}px)`;
    for (const source of f.glassSources) ctx.drawImage(source, 0, 0, layout.width, layout.height);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(22, 26, 34, 0.3)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
  } else {
    ctx.fillStyle = 'rgba(58, 64, 76, 0.72)';
  }
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  const sheen = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.20)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0.03)');
  sheen.addColorStop(1, 'rgba(10,14,22,0.20)');
  ctx.fillStyle = sheen;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
  roundedRect(ctx, rect, radius);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.42)';
  ctx.stroke();
}

function drawEnd(f: HudFrame): { rects: Rect[]; titleAlpha: number } {
  const { ctx, layout, settings, state, itinerary, theme } = f;
  if (state.phase !== 'end' || !settings.showEndCard) return { rects: [], titleAlpha: 0 };
  const rects: Rect[] = [];
  const titleAlpha = smoothstep(0.12, 0.38, state.end);
  const title = settings.title.trim();
  if (title && titleAlpha > 0.01) {
    ctx.globalAlpha = titleAlpha;
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.text;
    shadow(ctx, f, 26);
    const size = fitFont(ctx, title, 800, 74, layout.endTitle.maxWidth, 40);
    const y = layout.endTitle.y + (1 - titleAlpha) * -16;
    ctx.fillText(ellipsize(ctx, title, layout.endTitle.maxWidth), layout.endTitle.x, y);
    rects.push({ x: layout.endTitle.x - layout.endTitle.maxWidth / 2, y: y - size, w: layout.endTitle.maxWidth, h: size + 20 });
    const subtitle = settings.subtitle.trim();
    if (subtitle) {
      ctx.font = font(500, 33);
      ctx.fillStyle = theme.subtext;
      shadow(ctx, f, 14);
      ctx.fillText(ellipsize(ctx, subtitle, layout.endTitle.maxWidth), layout.endTitle.x, y + 56);
      rects[rects.length - 1].h += 56;
    }
    noShadow(ctx);
    ctx.globalAlpha = 1;
  }

  const alpha = smoothstep(0.24, 0.56, state.end);
  if (alpha <= 0.01) return { rects, titleAlpha };
  const stats = settings.endStats.map((key) => {
    const value = itinerary.stats[key];
    return { value: String(value), label: statLabel(key, value, itinerary) };
  });
  const base = layout.endCard;
  const h = stats.length ? base.h : base.h * 0.56;
  const rect: Rect = { x: base.x, y: base.y + (base.h - h) + (1 - easeOutCubic(alpha)) * 44, w: base.w, h };
  rects.push({ ...rect, y: base.y });
  const k = base.h / 440;

  ctx.globalAlpha = alpha;
  ctx.save();
  shadow(ctx, f, 60, 'rgba(0,0,0,0.5)');
  roundedRect(ctx, rect, 44 * k);
  ctx.fillStyle = settings.endCardStyle === 'glass' ? 'rgba(20,24,32,0.35)' : 'rgba(12, 14, 19, 0.9)';
  ctx.fill();
  ctx.restore();
  if (settings.endCardStyle === 'glass') {
    drawGlass(f, rect, 44 * k);
  } else {
    roundedRect(ctx, rect, 44 * k);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.stroke();
  }

  const cx = rect.x + rect.w / 2;
  const value = formatDistance(itinerary.totalKm, settings.unit);
  const unitSize = 58 * k;
  ctx.font = font(500, unitSize);
  const unitW = measure(ctx, settings.unit);
  const gap = 22 * k;
  const numberSize = fitFont(ctx, value, 800, 156 * k, rect.w - 150 * k - unitW - gap, 70 * k);
  const numberW = measure(ctx, value);
  const total = numberW + gap + unitW;
  const numberY = rect.y + (stats.length ? 0.43 : 0.68) * rect.h;
  ctx.textAlign = 'left';
  ctx.fillStyle = WHITE;
  if (settings.endCardStyle === 'glass') shadow(ctx, f, 18, 'rgba(0,0,0,0.3)');
  ctx.font = font(800, numberSize);
  ctx.fillText(value, cx - total / 2, numberY);
  ctx.font = font(500, unitSize);
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fillText(settings.unit, cx - total / 2 + numberW + gap, numberY);

  if (stats.length) {
    noShadow(ctx);
    const lineY = rect.y + rect.h * 0.565;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(rect.x + 50 * k, lineY, rect.w - 100 * k, 2);
    const column = (rect.w - 60 * k) / stats.length;
    stats.forEach((stat, i) => {
      const x = rect.x + 30 * k + column * (i + 0.5);
      ctx.textAlign = 'center';
      if (settings.endCardStyle === 'glass') shadow(ctx, f, 14, 'rgba(0,0,0,0.28)');
      ctx.font = font(800, 80 * k);
      ctx.fillStyle = WHITE;
      ctx.fillText(stat.value, x, rect.y + rect.h * 0.79);
      ctx.font = font(600, 25 * k);
      ctx.fillStyle = 'rgba(255,255,255,0.74)';
      fillText(ctx, stat.label, x + 0.9 * k, rect.y + rect.h * 0.905, 1.8 * k);
      if (i > 0 && settings.endCardStyle === 'glass') {
        noShadow(ctx);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(rect.x + 30 * k + column * i, rect.y + rect.h * 0.63, 2, rect.h * 0.28);
      }
    });
  }
  noShadow(ctx);
  ctx.globalAlpha = 1;
  return { rects, titleAlpha };
}

function drawCredit(f: HudFrame): void {
  const { ctx, layout, settings, theme } = f;
  if (!settings.showCredit || !f.credit) return;
  ctx.font = font(500, 20);
  ctx.textAlign = 'center';
  ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.62)' : 'rgba(11,18,32,0.62)';
  shadow(ctx, f, 8);
  ctx.fillText(f.credit, layout.width / 2, layout.height - 26);
  noShadow(ctx);
}

/** Paints routes, markers, labels and all HUD cards for one frame. Shared by preview and export. */
export function drawHud(f: HudFrame): void {
  const { ctx, layout, state } = f;
  ctx.save();
  ctx.setTransform(f.scale, 0, 0, f.scale, 0, 0);
  if (f.clear) ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textBaseline = 'alphabetic';

  const endGlow = state.phase === 'end' ? 0.25 + 0.6 * smoothstep(0, 0.5, state.end) : 0;
  const titlePreview = state.phase === 'end' && f.settings.showEndCard ? smoothstep(0.12, 0.38, state.end) : 0;
  drawScrims(f, titlePreview);
  const dots = drawRoutes(f, endGlow);
  drawDots(f, dots);
  const marker = drawTraveller(f);
  drawFloatingKm(f, marker);

  // Card areas are reserved first so labels avoid them; the cards are painted above the labels.
  const reserved: Rect[] = [];
  const counterRect = f.settings.showCounter && !(state.phase === 'end' && f.settings.showEndCard) ? counterBounds(f) : null;
  if (counterRect) reserved.push(counterRect);
  const cardRect = tripCardBounds(f);
  if (cardRect) reserved.push(cardRect);
  if (state.phase === 'end' && f.settings.showEndCard) {
    reserved.push(layout.endCard, {
      x: layout.endTitle.x - layout.endTitle.maxWidth / 2,
      y: layout.endTitle.y - 80,
      w: layout.endTitle.maxWidth,
      h: 150,
    });
  }
  drawLabels(f, reserved);
  drawCountryReveal(f);
  drawCounter(f);
  drawTripCard(f);
  drawEnd(f);
  drawCredit(f);
  ctx.restore();
}

function counterBounds(f: HudFrame): Rect {
  const { layout } = f;
  return { x: layout.width / 2 - 330, y: layout.counterY - 110, w: 660, h: layout.counterLabelY - layout.counterY + 140 };
}

function tripCardBounds(f: HudFrame): Rect | null {
  const { layout, settings, state } = f;
  if (!settings.showTripCard || state.tripIndex < 0 || state.phase === 'end') return null;
  const w = layout.tripCardMaxWidth;
  return { x: (layout.width - w) / 2, y: layout.tripCardTop, w, h: 262 };
}
