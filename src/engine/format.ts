import { KM_PER_MILE } from './geo';
import type { DistanceUnit } from './types';

export function groupThousands(value: number, separator = ','): string {
  const rounded = Math.round(Math.abs(value));
  const digits = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return value < 0 && rounded !== 0 ? `-${digits}` : digits;
}

export function convertDistance(km: number, unit: DistanceUnit): number {
  return unit === 'mi' ? km / KM_PER_MILE : km;
}

/** "12,132" for 12132.4 km, or the same distance in miles. */
export function formatDistance(km: number, unit: DistanceUnit = 'km'): string {
  return groupThousands(convertDistance(km, unit));
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, seconds);
  const whole = Math.floor(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${Math.floor((s - whole) * 10)}`;
}
