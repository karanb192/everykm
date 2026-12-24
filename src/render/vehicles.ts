import { shade, type TransportMode } from '../engine';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const PLANE = new Path2D(
  'M0 -46 C4 -46 6 -38 6 -28 L6 -12 L44 12 L44 20 L6 8 L5 30 L18 40 L18 46 L2 41 L0 46 L-2 41 L-18 46 L-18 40 L-5 30 L-6 8 L-44 20 L-44 12 L-6 -12 L-6 -28 C-6 -38 -4 -46 0 -46 Z',
);
const SHIP_HULL = new Path2D('M0 -46 C16 -30 20 -8 20 22 L16 44 L-16 44 L-20 22 C-20 -8 -16 -30 0 -46 Z');
const SHIP_DECK = new Path2D('M0 -34 C10 -22 13 -6 13 20 L11 37 L-11 37 L-13 20 C-13 -6 -10 -22 0 -34 Z');

const BODY = '#ffffff';
const GLASS = '#1f2937';
const DARK = '#111827';

function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fillRounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color: string): void {
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function outline(ctx: Ctx, path?: Path2D): void {
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(15,23,42,0.55)';
  if (path) ctx.stroke(path);
  else ctx.stroke();
}

/** Each drawer paints a top-down vehicle in a 100-unit box centred on the origin, nose pointing up. */
const DRAWERS: Record<Exclude<TransportMode, 'avatar' | 'walk'>, (ctx: Ctx, color: string) => void> = {
  plane(ctx) {
    ctx.fillStyle = BODY;
    ctx.fill(PLANE);
    outline(ctx, PLANE);
    fillRounded(ctx, -3, -38, 6, 8, 3, GLASS);
  },
  car(ctx, color) {
    fillRounded(ctx, -21, -14, 5, 8, 2, DARK);
    fillRounded(ctx, 16, -14, 5, 8, 2, DARK);
    fillRounded(ctx, -17, -35, 34, 70, 11, BODY);
    outline(ctx);
    ctx.fillStyle = GLASS;
    ctx.beginPath();
    ctx.moveTo(-13, -15);
    ctx.lineTo(13, -15);
    ctx.lineTo(10, -3);
    ctx.lineTo(-10, -3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-10, 16);
    ctx.lineTo(10, 16);
    ctx.lineTo(12, 25);
    ctx.lineTo(-12, 25);
    ctx.closePath();
    ctx.fill();
    fillRounded(ctx, -10, -1, 20, 15, 3, color);
    fillRounded(ctx, -14, -33, 7, 4, 2, '#fde68a');
    fillRounded(ctx, 7, -33, 7, 4, 2, '#fde68a');
  },
  bus(ctx, color) {
    fillRounded(ctx, -17, -45, 34, 90, 8, BODY);
    outline(ctx);
    fillRounded(ctx, -13, -41, 26, 10, 3, GLASS);
    fillRounded(ctx, -12, 35, 24, 5, 2, GLASS);
    fillRounded(ctx, -17, -26, 4, 56, 1, color);
    fillRounded(ctx, 13, -26, 4, 56, 1, color);
    fillRounded(ctx, -8, -22, 16, 14, 3, '#d1d5db');
    fillRounded(ctx, -8, 4, 16, 14, 3, '#d1d5db');
  },
  train(ctx, color) {
    fillRounded(ctx, -13, -48, 26, 96, 12, BODY);
    outline(ctx);
    fillRounded(ctx, -9, -43, 18, 11, 5, GLASS);
    fillRounded(ctx, -3.5, -26, 7, 68, 3, color);
    ctx.fillStyle = 'rgba(15,23,42,0.5)';
    ctx.fillRect(-13, 0, 26, 2.5);
  },
  motorcycle(ctx, color) {
    fillRounded(ctx, -4.5, -47, 9, 24, 4, DARK);
    fillRounded(ctx, -5.5, 22, 11, 25, 4.5, DARK);
    fillRounded(ctx, -22, -29, 44, 6, 3, '#374151');
    fillRounded(ctx, -8.5, -25, 17, 49, 8, BODY);
    outline(ctx);
    ctx.beginPath();
    ctx.arc(0, -27, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fde68a';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 4, 10.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = BODY;
    ctx.stroke();
  },
  ship(ctx, color) {
    ctx.fillStyle = BODY;
    ctx.fill(SHIP_HULL);
    outline(ctx, SHIP_HULL);
    ctx.fillStyle = '#dbe3ec';
    ctx.fill(SHIP_DECK);
    fillRounded(ctx, -9, -4, 18, 28, 4, '#aab6c5');
    ctx.beginPath();
    ctx.arc(0, 10, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  },
};

function drawWalker(ctx: Ctx, color: string): void {
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, Math.PI * 2);
  ctx.fillStyle = BODY;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.fillStyle = DARK;
  ctx.beginPath();
  ctx.arc(3, -23, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(1, -11);
  ctx.lineTo(-3, 7);
  ctx.moveTo(-3, 7);
  ctx.lineTo(8, 17);
  ctx.lineTo(7, 30);
  ctx.moveTo(-3, 7);
  ctx.lineTo(-10, 19);
  ctx.lineTo(-18, 29);
  ctx.moveTo(0, -8);
  ctx.lineTo(11, 0);
  ctx.lineTo(17, -4);
  ctx.moveTo(0, -8);
  ctx.lineTo(-10, 1);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(18, -8);
  ctx.lineTo(21, 30);
  ctx.stroke();
}

function drawAvatar(ctx: Ctx, color: string, image: CanvasImageSource | null): void {
  const r = 44;
  ctx.beginPath();
  ctx.arc(0, 0, r + 5, 0, Math.PI * 2);
  ctx.fillStyle = BODY;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();
  if (image) {
    const size = image as { width: number; height: number };
    const scale = Math.max((r * 2) / size.width, (r * 2) / size.height);
    const w = size.width * scale;
    const h = size.height * scale;
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
  } else {
    const gradient = ctx.createLinearGradient(-r, -r, r, r);
    gradient.addColorStop(0, shade(color, 0.15));
    gradient.addColorStop(1, shade(color, -0.45));
    ctx.fillStyle = gradient;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.beginPath();
    ctx.arc(0, -9, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-30, 46);
    ctx.bezierCurveTo(-30, 20, -15, 12, 0, 12);
    ctx.bezierCurveTo(15, 12, 30, 20, 30, 46);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(0, 0, r + 5, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(15,23,42,0.35)';
  ctx.stroke();
}

export interface MarkerOptions {
  mode: TransportMode;
  x: number;
  y: number;
  /** Screen heading in radians, 0 = pointing right. Ignored by the walker and the avatar. */
  heading: number;
  /** Height of the marker in the current canvas units. */
  size: number;
  color: string;
  alpha: number;
  /** Backing-store pixels per canvas unit; canvas shadows ignore the transform, so they need it. */
  pixelScale: number;
  avatar: CanvasImageSource | null;
}

export function drawMarker(ctx: Ctx, o: MarkerOptions): void {
  if (o.alpha <= 0.01) return;
  const upright = o.mode === 'avatar' || o.mode === 'walk';
  ctx.save();
  ctx.globalAlpha *= o.alpha;
  ctx.translate(o.x, o.y);
  if (!upright) ctx.rotate(o.heading + Math.PI / 2);
  ctx.scale(o.size / 100, o.size / 100);
  // The drop shadow is cast once by the silhouette; details are then painted without it,
  // otherwise every window and stripe would smear its own shadow over the body.
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = o.size * 0.16 * o.pixelScale;
  ctx.shadowOffsetY = o.size * 0.07 * o.pixelScale;
  ctx.fillStyle = BODY;
  ctx.beginPath();
  SILHOUETTES[o.mode](ctx);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  if (o.mode === 'avatar') drawAvatar(ctx, o.color, o.avatar);
  else if (o.mode === 'walk') drawWalker(ctx, o.color);
  else DRAWERS[o.mode](ctx, o.color);
  ctx.restore();
}

const SILHOUETTES: Record<TransportMode, (ctx: Ctx) => void> = {
  plane: (ctx) => ctx.fill(PLANE),
  car: (ctx) => ctx.roundRect(-17, -35, 34, 70, 11),
  bus: (ctx) => ctx.roundRect(-17, -45, 34, 90, 8),
  train: (ctx) => ctx.roundRect(-13, -48, 26, 96, 12),
  motorcycle: (ctx) => ctx.roundRect(-8.5, -47, 17, 94, 8),
  ship: (ctx) => ctx.fill(SHIP_HULL),
  walk: (ctx) => ctx.arc(0, 0, 42, 0, Math.PI * 2),
  avatar: (ctx) => ctx.arc(0, 0, 49, 0, Math.PI * 2),
};

export const MARKER_SIZE: Record<TransportMode, number> = {
  plane: 128,
  train: 112,
  car: 100,
  motorcycle: 104,
  bus: 108,
  ship: 112,
  walk: 92,
  avatar: 108,
};
