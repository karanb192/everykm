import { normalizeProject, type Project } from '../engine';
import { PRESETS } from '../presets';

const KEY = 'everykm.projects.earlier.v1';
const LIMIT = 3;

export interface EarlierProject {
  savedAt: number;
  project: Project;
}

export interface Kept {
  /** The list as it now stands. */
  list: EarlierProject[];
  /** False for an empty map or an untouched preset, which are not worth keeping. */
  needed: boolean;
  /** True when the map is on the list. */
  kept: boolean;
}

/** The same map loaded twice gets new ids and may list its keys in another order, so neither counts. */
function signature(project: Project): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (typeof value !== 'object' || value === null) return value;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const field = (value as Record<string, unknown>)[key];
      if (key !== 'id' && field !== undefined) out[key] = canonical(field);
    }
    return out;
  };
  return JSON.stringify(canonical(normalizeProject(project)));
}

let presetSignatures: Set<string> | null = null;
function isUntouchedPreset(sig: string): boolean {
  presetSignatures ??= new Set(PRESETS.map((preset) => signature(preset.build())));
  return presetSignatures.has(sig);
}

export function earlierProjects(): EarlierProject[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((entry): entry is { savedAt: unknown; project: unknown } => typeof entry === 'object' && entry !== null && 'project' in entry)
      .map((entry) => ({ savedAt: Number(entry.savedAt) || 0, project: normalizeProject(entry.project) }))
      .slice(0, LIMIT);
  } catch {
    return [];
  }
}

function write(list: EarlierProject[]): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function keepIn(before: EarlierProject[], project: Project): Kept {
  if (project.trips.length === 0) return { list: before, needed: false, kept: false };
  const sig = signature(project);
  if (isUntouchedPreset(sig)) return { list: before, needed: false, kept: false };
  let savedAt = Date.now();
  while (before.some((entry) => entry.savedAt === savedAt)) savedAt += 1;
  let list = [{ savedAt, project }, ...before.filter((entry) => signature(entry.project) !== sig)].slice(0, LIMIT);
  // Storage may be full: give up the oldest maps until the newest one fits.
  while (list.length > 0 && !write(list)) list = list.slice(0, -1);
  return { list, needed: true, kept: list.length > 0 };
}

/**
 * Keeps a map that is about to be replaced as a whole (by a share link, a preset, an imported
 * file or a pasted itinerary). Autosave would otherwise overwrite it for good, and undo does not
 * survive a reload.
 */
export function keepEarlier(project: Project): Kept {
  return keepIn(earlierProjects(), project);
}

/**
 * Takes one earlier map off the list and keeps the outgoing map in its place. The entry leaves
 * first, so opening an earlier map never pushes another one off the end of the list.
 */
export function swapEarlier(savedAt: number, outgoing: Project): Kept {
  const rest = earlierProjects().filter((entry) => entry.savedAt !== savedAt);
  const result = keepIn(rest, outgoing);
  if (!result.kept) write(rest);
  return result.kept ? result : { ...result, list: rest };
}

export function dropEarlier(savedAt: number): EarlierProject[] {
  const list = earlierProjects().filter((entry) => entry.savedAt !== savedAt);
  write(list);
  return list;
}

/**
 * Saves the open map, giving up earlier maps, oldest first, while the browser refuses the write.
 * The open map matters more than the ones kept as a safety net.
 */
export function saveMakingRoom(save: () => boolean): { saved: boolean; list: EarlierProject[] } {
  let list = earlierProjects();
  let saved = save();
  while (!saved && list.length > 0) {
    list = list.slice(0, -1);
    write(list);
    saved = save();
  }
  return { saved, list };
}
