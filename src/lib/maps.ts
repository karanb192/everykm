import { normalizeProject, uid, type Project } from '../engine';

/**
 * Every map is saved under its own key, so opening a shared link, a preset or an imported file
 * starts a new map instead of replacing one, and a failed write can only ever affect the map
 * being saved. There is no index to keep in step: the keys themselves are the list.
 */
// The keys keep the app's first name: renaming them would hide every map saved so far.
const PREFIX = 'everykm.map.';
const OPEN_KEY = 'everykm.open.v1';
/** The single key the app used before it kept more than one map. It stays readable and writable as it was. */
const FIRST_KEY = 'everykm.project.v1';
const FIRST_ID = 'first';

export interface MapSummary {
  id: string;
  name: string;
  trips: number;
  /** 0 for a map saved before the app recorded when. */
  savedAt: number;
}

const keyOf = (id: string): string => (id === FIRST_ID ? FIRST_KEY : PREFIX + id);
const store = (): Storage => window.localStorage;

/** A stored map as text, split into when it was saved and the raw project. Null when unreadable. */
function parse(id: string, raw: string | null): { savedAt: number; project: unknown } | null {
  if (raw === null) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    if (id === FIRST_ID) return { savedAt: 0, project: data };
    const entry = data as { savedAt?: unknown; project?: unknown };
    if (typeof entry.project !== 'object' || entry.project === null) return null;
    return { savedAt: Number(entry.savedAt) || 0, project: entry.project };
  } catch {
    return null;
  }
}

/** One entry's text. A read the browser refuses counts as an entry that is not there. */
function raw(id: string): string | null {
  try {
    return store().getItem(keyOf(id));
  } catch {
    return null;
  }
}

function ids(): string[] {
  const found: string[] = [];
  try {
    for (let i = 0; i < store().length; i++) {
      const key = store().key(i);
      if (key === FIRST_KEY) found.push(FIRST_ID);
      else if (key?.startsWith(PREFIX)) found.push(key.slice(PREFIX.length));
    }
  } catch {
    // Storage is switched off. The app still works, it just cannot keep anything.
  }
  return found;
}

/** The maps saved in this browser, newest first. A map that cannot be read is left out, never deleted. */
export function listMaps(): MapSummary[] {
  const maps: MapSummary[] = [];
  for (const id of ids()) {
    const entry = parse(id, raw(id));
    if (!entry) continue;
    const project = entry.project as { name?: unknown; trips?: unknown };
    maps.push({
      id,
      name: typeof project.name === 'string' && project.name.trim() ? project.name.trim().slice(0, 80) : 'My travel recap',
      trips: Array.isArray(project.trips) ? project.trips.length : 0,
      savedAt: entry.savedAt,
    });
  }
  return maps.sort((a, b) => b.savedAt - a.savedAt);
}

/** A saved map, whole: the trip and stop limits never trim the user's own work. */
export function readMap(id: string): Project | null {
  try {
    const entry = parse(id, raw(id));
    return entry ? normalizeProject(entry.project, { caps: false }) : null;
  } catch {
    return null;
  }
}

/** Saves one map. False when the browser refused the write; every other map is untouched either way. */
export function writeMap(id: string, project: Project, now: number = Date.now()): boolean {
  try {
    // The first map keeps its old shape, so a copy of the app from before this change still reads it.
    store().setItem(keyOf(id), JSON.stringify(id === FIRST_ID ? project : { savedAt: now, project }));
    return true;
  } catch {
    return false;
  }
}

/** Deletes one map. False when it is still there afterwards. */
export function removeMap(id: string): boolean {
  try {
    store().removeItem(keyOf(id));
    if (store().getItem(OPEN_KEY) === id) store().removeItem(OPEN_KEY);
  } catch {
    // Checked below: what matters is whether the map is gone.
  }
  return !ids().includes(id);
}

/** Records which map to reopen next time. Losing this costs nothing but a wrong first screen. */
export function rememberOpen(id: string): void {
  try {
    store().setItem(OPEN_KEY, id);
  } catch {
    // Storage is full or off; the newest map is reopened instead.
  }
}

/** The map to reopen: the one last open if it still exists, otherwise the newest. */
export function lastOpenId(): string | null {
  const saved = ids();
  if (saved.length === 0) return null;
  let remembered: string | null = null;
  try {
    remembered = store().getItem(OPEN_KEY);
  } catch {
    remembered = null;
  }
  if (remembered !== null && saved.includes(remembered)) return remembered;
  return listMaps()[0]?.id ?? null;
}

export function newMapId(): string {
  const taken = new Set(ids());
  let id = uid('m');
  while (taken.has(id) || id === FIRST_ID) id = uid('m');
  return id;
}
