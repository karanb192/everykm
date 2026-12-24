import type { PaletteId } from './types';

export interface Palette {
  id: PaletteId;
  name: string;
  colors: string[];
}

export const PALETTES: Record<PaletteId, Palette> = {
  'neon-prism': {
    id: 'neon-prism',
    name: 'Neon Prism',
    colors: ['#38bdf8', '#ff4d6d', '#4ade80', '#fbbf24', '#a78bfa', '#fb923c', '#f472b6', '#2dd4bf', '#bef264', '#818cf8'],
  },
  'sunset-gold': {
    id: 'sunset-gold',
    name: 'Sunset Gold',
    colors: ['#ffd166', '#ff9f1c', '#ff6b35', '#f94144', '#ffbe0b', '#f3722c', '#ffe29a', '#e85d04'],
  },
  'ocean-cyan': {
    id: 'ocean-cyan',
    name: 'Ocean Cyan',
    colors: ['#22d3ee', '#38bdf8', '#2dd4bf', '#60a5fa', '#67e8f9', '#34d399', '#93c5fd', '#5eead4'],
  },
  'minimal-white': {
    id: 'minimal-white',
    name: 'Minimal White',
    colors: ['#ffffff', '#e5e7eb', '#f8fafc', '#d4d4d8'],
  },
};

export function paletteColor(palette: PaletteId, index: number): string {
  const colors = (PALETTES[palette] ?? PALETTES['neon-prism']).colors;
  return colors[((index % colors.length) + colors.length) % colors.length];
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
}

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/** Blends a colour toward white (amount > 0) or black (amount < 0). */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(amount));
  const mix = (c: number) => Math.round(c + (target - c) * t);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}
