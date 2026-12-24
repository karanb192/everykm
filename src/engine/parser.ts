import { haversineKm } from './geo';
import { guessMode, parseMode } from './modes';
import { createStop, uid } from './project';
import type { Place, TransportMode, Trip } from './types';

export interface ParsedStop {
  /** Display name as typed, tidied up. */
  name: string;
  /** Text to geocode when the bundled dataset has no match. */
  query: string;
  /** Transport used to reach this stop, when stated. */
  mode?: TransportMode;
  place?: Place;
}

export interface ParsedTrip {
  title?: string;
  /** Mode stated for the whole trip, when exactly one was given. */
  mode?: TransportMode;
  stops: ParsedStop[];
}

export interface ParseResult {
  trips: ParsedTrip[];
  /** Unique geocoding queries the resolver could not answer. */
  unresolved: string[];
  warnings: string[];
}

export type PlaceResolver = (name: string) => Place | undefined;

// \u2013 and \u2014 are the en and em dash, which people type as arrows.
const ARROW = /\s*(?:-+>|=+>|→|⟶|➔|➜|➝|➡\ufe0f?|»|>)\s*|\s+(?:to|then)\s+|\s+[-\u2013\u2014]\s+/i;
const HAS_ARROW = new RegExp(ARROW.source, 'i');
const HOME_LINE = /^(?:home|hub|base|from)\s*[:=]\s*(.+)$/i;
const GENERIC_TITLE = /^(?:trip|day|leg|route|journey)\s*#?\d*$/i;
const BULLET = /^\s*(?:[-*•·▪◦]+|\d+\s*[.)])\s+/;
const MODE_EMOJI = /(?:✈|🛫|🛬|🛩|🚆|🚂|🚄|🚅|🚉|🚇|🚗|🚙|🚕|🚘|🏍|🛵|🚌|🚍|🚐|🚢|⛴|🛳|⛵|🚤|🚶|🥾|🧗)\ufe0f?/u;

function titleCase(text: string): string {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/(^|[\s\-/(])([a-z\u00e0-\u024f])/g, (_, lead: string, ch: string) => lead + ch.toUpperCase());
}

/** True when "…, piece" continues the place before the comma ("Paris, France") instead of starting a trip. */
function isQualifier(current: string, piece: string, resolve?: PlaceResolver): boolean {
  if (!resolve) return false;
  const before = parseStop(current.split(ARROW).pop() ?? '')?.name;
  const after = parseStop(piece.split(ARROW)[0] ?? '')?.name;
  if (!before || !after) return false;
  return resolve(`${before}, ${after}`) !== undefined;
}

function splitTrips(text: string, resolve?: PlaceResolver): string[] {
  const out: string[] = [];
  for (const line of text.split(/[\r\n;|]+/)) {
    const pieces = line.split(',');
    let current = '';
    for (const piece of pieces) {
      // A comma starts a new trip only when what follows looks like a route of its own and is
      // not a country or region qualifying the place just before it.
      if (current && HAS_ARROW.test(piece) && HAS_ARROW.test(current) && !isQualifier(current, piece, resolve)) {
        out.push(current);
        current = piece;
      } else {
        current = current ? `${current},${piece}` : piece;
      }
    }
    if (current.trim()) out.push(current);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

function parseStop(token: string): ParsedStop | null {
  let text = token.trim();
  let mode: TransportMode | undefined;
  const hints: string[] = [];

  const emoji = text.match(MODE_EMOJI);
  if (emoji) {
    mode = parseMode(emoji[0]);
    text = text.replace(new RegExp(MODE_EMOJI.source, 'gu'), ' ');
  }
  text = text.replace(/[([{]([^)\]}]*)[)\]}]/g, (_, inner: string) => {
    const m = parseMode(inner);
    if (m) mode = mode ?? m;
    else if (inner.trim()) hints.push(inner.trim());
    return ' ';
  });
  const suffix = text.match(/\s+(?:by|via|on)\s+(?:an?\s+|the\s+)?([a-z ]+)$/i);
  if (suffix) {
    const m = parseMode(suffix[1]);
    if (m) {
      mode = mode ?? m;
      text = text.slice(0, suffix.index);
    }
  }
  text = text.replace(/\s+/g, ' ').replace(/^[\s,.:]+|[\s,.:]+$/g, '');
  if (!text) return null;
  const name = titleCase(text);
  const stop: ParsedStop = { name, query: hints.length ? `${name}, ${hints.join(', ')}` : name };
  if (mode) stop.mode = mode;
  return stop;
}

/**
 * Parses free-form itineraries such as
 *   "Delhi -> Varanasi (train), Delhi -> Mumbai (flight)"
 * or one trip per line, with optional "Title:" prefixes and a "Home: Delhi" line that turns
 * single destinations into trips from home.
 */
export function parseItinerary(text: string, resolve?: PlaceResolver): ParseResult {
  const result: ParseResult = { trips: [], unresolved: [], warnings: [] };
  const unresolved = new Set<string>();
  let home: ParsedStop | null = null;

  const finishStop = (stop: ParsedStop): ParsedStop => {
    const place = resolve?.(stop.query) ?? resolve?.(stop.name);
    if (place) stop.place = place;
    else unresolved.add(stop.query);
    return stop;
  };

  const pushTrip = (stops: ParsedStop[], title?: string) => {
    const modes = stops.map((s) => s.mode).filter((m): m is TransportMode => !!m);
    const trip: ParsedTrip = { stops: stops.map(finishStop) };
    if (title) trip.title = title;
    const onlyOne = modes.length === 1 && (stops[stops.length - 1].mode || stops[0].mode);
    const allSame = modes.length > 0 && modes.length === stops.length - 1 && modes.every((m) => m === modes[0]) && !stops[0].mode;
    if (onlyOne || allSame) {
      trip.mode = modes[0];
      for (const s of trip.stops) delete s.mode;
    } else if (modes.length > 0) {
      trip.mode = stops[0].mode ?? modes[0];
      delete trip.stops[0].mode;
    }
    result.trips.push(trip);
  };

  for (const raw of splitTrips(text, resolve)) {
    let line = raw.replace(BULLET, '').trim();
    if (!line) continue;

    const homeMatch = line.match(HOME_LINE);
    if (homeMatch && !HAS_ARROW.test(homeMatch[1])) {
      home = parseStop(homeMatch[1]);
      continue;
    }

    let title: string | undefined;
    const colon = line.indexOf(':');
    if (colon > 0 && colon < line.length - 1) {
      const head = line.slice(0, colon).trim();
      const tail = line.slice(colon + 1).trim();
      if (!HAS_ARROW.test(head) && (HAS_ARROW.test(tail) || home)) {
        if (!GENERIC_TITLE.test(head)) title = head;
        line = tail;
      }
    }

    if (!HAS_ARROW.test(line)) {
      const names = line.split(',').map(parseStop).filter((s): s is ParsedStop => s !== null);
      if (home && names.length > 0) {
        for (const stop of names) pushTrip([{ ...home }, stop], names.length === 1 ? title : undefined);
      } else if (names.length > 0) {
        result.warnings.push(`"${line}" needs at least two places joined by ->`);
      }
      continue;
    }

    const stops = line.split(ARROW).map(parseStop).filter((s): s is ParsedStop => s !== null);
    if (stops.length < 2) {
      result.warnings.push(`"${line}" needs at least two places`);
      continue;
    }
    pushTrip(stops, title);
  }

  result.unresolved = [...unresolved];
  return result;
}

/**
 * Builds trips from a parse result. Stops without coordinates are dropped, and a trip is kept
 * only if at least two stops remain. Missing modes are guessed from the trip's longest leg.
 */
export function tripsFromParsed(result: ParseResult, extra: Record<string, Place | undefined> = {}): Trip[] {
  const trips: Trip[] = [];
  for (const parsed of result.trips) {
    const stops = parsed.stops
      .map((s) => ({ parsed: s, place: s.place ?? extra[s.query] }))
      .filter((s): s is { parsed: ParsedStop; place: Place } => !!s.place);
    if (stops.length < 2) continue;
    let longest = 0;
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1].place;
      const b = stops[i].place;
      longest = Math.max(longest, haversineKm([a.lng, a.lat], [b.lng, b.lat]));
    }
    const trip: Trip = {
      id: uid('t'),
      mode: parsed.mode ?? guessMode(longest),
      stops: stops.map(({ parsed: s, place }, i) => createStop({ ...place, name: s.name }, i > 0 ? s.mode : undefined)),
    };
    if (parsed.title) trip.title = parsed.title;
    trips.push(trip);
  }
  return trips;
}
