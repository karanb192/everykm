import { TRANSPORT_MODES, type TransportMode } from './types';

export const MODE_LABELS: Record<TransportMode, string> = {
  plane: 'Plane',
  train: 'Train',
  car: 'Car',
  motorcycle: 'Motorcycle',
  bus: 'Bus',
  ship: 'Ship / Ferry',
  walk: 'Walk / Trek',
  avatar: 'Custom avatar',
};

const SYNONYMS: Record<Exclude<TransportMode, 'avatar'>, string[]> = {
  plane: ['plane', 'flight', 'flights', 'fly', 'flew', 'air', 'airplane', 'aeroplane', 'aircraft', 'jet', '✈', '🛫', '🛬', '🛩'],
  train: ['train', 'rail', 'railway', 'railways', 'metro', 'tgv', 'shinkansen', 'vande bharat', 'rajdhani', '🚆', '🚂', '🚄', '🚅', '🚉', '🚇'],
  car: ['car', 'drive', 'drove', 'driving', 'road', 'road trip', 'roadtrip', 'taxi', 'cab', 'jeep', 'suv', 'auto', '🚗', '🚙', '🚕', '🚘'],
  motorcycle: ['motorcycle', 'motorbike', 'bike', 'biking', 'scooter', 'scooty', 'bullet', 'moto', 'two wheeler', '🏍', '🛵'],
  bus: ['bus', 'coach', 'volvo', 'shuttle', 'minibus', '🚌', '🚍', '🚐'],
  ship: ['ship', 'ferry', 'boat', 'cruise', 'sail', 'sailing', 'yacht', 'houseboat', '🚢', '⛴', '🛳', '⛵', '🚤'],
  walk: ['walk', 'walking', 'trek', 'trekking', 'hike', 'hiking', 'foot', 'on foot', 'run', '🚶', '🥾', '🧗'],
};

const LOOKUP = new Map<string, TransportMode>();
for (const [mode, words] of Object.entries(SYNONYMS) as Array<[TransportMode, string[]]>) {
  for (const word of words) LOOKUP.set(word, mode);
}
LOOKUP.set('avatar', 'avatar');

export function isTransportMode(value: unknown): value is TransportMode {
  return typeof value === 'string' && (TRANSPORT_MODES as readonly string[]).includes(value);
}

/** Maps free text such as "flight", "by Train" or "🚌" to a transport mode. */
export function parseMode(text: string): TransportMode | undefined {
  const cleaned = text
    .toLowerCase()
    .replace(/\ufe0f/g, '')
    .replace(/^(?:by|via|on|in|a|an|the|took)\s+/g, '')
    .replace(/[.!]+$/g, '')
    .trim();
  if (!cleaned) return undefined;
  const direct = LOOKUP.get(cleaned);
  if (direct) return direct;
  for (const token of cleaned.split(/[\s/,&+-]+/)) {
    const hit = LOOKUP.get(token);
    if (hit) return hit;
  }
  for (const [word, mode] of LOOKUP) {
    if (/[^\x00-\x7f]/.test(word) && cleaned.includes(word)) return mode;
  }
  return undefined;
}

/** Sensible default when the traveller did not say how they got there. */
export function guessMode(km: number): TransportMode {
  if (km >= 700) return 'plane';
  if (km < 8) return 'walk';
  return 'car';
}
