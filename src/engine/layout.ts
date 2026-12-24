import type { AspectRatio, Settings } from './types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface HudLayout {
  /** Design canvas, equal to the export resolution. */
  width: number;
  height: number;
  /** Baselines for the live distance counter. */
  counterY: number;
  counterLabelY: number;
  /** Top edge and maximum width of the trip card, which is centred horizontally. */
  tripCardTop: number;
  tripCardMaxWidth: number;
  countryRevealY: number;
  endTitle: { x: number; y: number; maxWidth: number };
  endCard: Rect;
  /** Area the routes should stay clear of while animating and on the end card. */
  travelInsets: Insets;
  endInsets: Insets;
}

export const EXPORT_SIZES: Record<AspectRatio, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
};

/** The map is laid out at half the export size and rendered at a pixel ratio of 2 for export. */
export const MAP_SCALE = 2;

type LayoutToggles = Pick<Settings, 'aspect' | 'showCounter' | 'showTripCard' | 'showEndCard'>;

export function hudLayout(settings: LayoutToggles): HudLayout {
  const { width, height } = EXPORT_SIZES[settings.aspect];
  const counterTop = settings.showCounter;
  const card = settings.showTripCard;
  if (settings.aspect === '9:16') {
    return {
      width,
      height,
      counterY: 236,
      counterLabelY: 292,
      tripCardTop: 1392,
      tripCardMaxWidth: 940,
      countryRevealY: 1250,
      endTitle: { x: width / 2, y: 268, maxWidth: 940 },
      endCard: { x: 110, y: 1210, w: 860, h: 440 },
      travelInsets: { top: counterTop ? 360 : 200, right: 110, bottom: card ? 620 : 380, left: 110 },
      endInsets: settings.showEndCard
        ? { top: 400, right: 130, bottom: 800, left: 130 }
        : { top: 260, right: 110, bottom: 380, left: 110 },
    };
  }
  if (settings.aspect === '16:9') {
    return {
      width,
      height,
      counterY: 142,
      counterLabelY: 190,
      tripCardTop: 776,
      tripCardMaxWidth: 1100,
      countryRevealY: 700,
      endTitle: { x: 1470, y: 322, maxWidth: 720 },
      endCard: { x: 1120, y: 384, w: 700, h: 400 },
      travelInsets: { top: counterTop ? 240 : 110, right: 200, bottom: card ? 340 : 130, left: 200 },
      endInsets: settings.showEndCard
        ? { top: 150, right: 900, bottom: 150, left: 130 }
        : { top: 130, right: 200, bottom: 130, left: 200 },
    };
  }
  return {
    width,
    height,
    counterY: 142,
    counterLabelY: 190,
    tripCardTop: 782,
    tripCardMaxWidth: 900,
    countryRevealY: 706,
    endTitle: { x: width / 2, y: 150, maxWidth: 900 },
    endCard: { x: 130, y: 650, w: 820, h: 360 },
    travelInsets: { top: counterTop ? 240 : 110, right: 110, bottom: card ? 340 : 130, left: 110 },
    endInsets: settings.showEndCard
      ? { top: 220, right: 130, bottom: 470, left: 130 }
      : { top: 130, right: 110, bottom: 130, left: 110 },
  };
}
