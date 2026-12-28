import { Bus, Car, CircleUserRound, Footprints, Motorbike, Plane, Ship, TrainFront, type LucideIcon } from 'lucide-react';
import type { TransportMode } from '../engine';
import { flagUrl } from '../render/assets';
import { cx } from './ui';

export const MODE_ICONS: Record<TransportMode, LucideIcon> = {
  plane: Plane,
  train: TrainFront,
  car: Car,
  motorcycle: Motorbike,
  bus: Bus,
  ship: Ship,
  walk: Footprints,
  avatar: CircleUserRound,
};

export function ModeIcon({ mode, size = 16, className }: { mode: TransportMode; size?: number; className?: string }) {
  const Icon = MODE_ICONS[mode];
  return <Icon size={size} className={className} aria-hidden />;
}

export function Flag({ code, className }: { code?: string; className?: string }) {
  const url = flagUrl(code);
  if (!url) return <span className={cx('inline-block h-3.5 w-5 shrink-0 rounded-[3px] bg-white/10', className)} aria-hidden />;
  return <img src={url} alt="" className={cx('inline-block h-3.5 w-5 shrink-0 rounded-[3px] object-cover ring-1 ring-black/20', className)} loading="lazy" />;
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className="shrink-0" aria-hidden>
      <defs>
        <linearGradient id="ek-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="0.55" stopColor="#ec4899" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#ek-logo)" />
      <path d="M7 23 C 9 9, 23 9, 25 21" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="7" cy="23" r="3" fill="#fff" />
      <circle cx="25" cy="21" r="3" fill="#0b0b12" stroke="#fff" strokeWidth="2" />
    </svg>
  );
}
