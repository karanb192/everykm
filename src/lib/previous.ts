import { normalizeProject, type Project } from '../engine';
import { PRESETS } from '../presets';

const KEY = 'everykm.projects.earlier.v1';
const LIMIT = 3;

export interface EarlierProject {
  savedAt: number;
  project: Project;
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

/**
 * Keeps a map that is about to be replaced as a whole (by a share link, a preset, an imported
 * file or a pasted itinerary). Autosave would otherwise overwrite it for good, and undo does not
 * survive a reload. Empty maps and untouched presets are not worth keeping.
 * Returns the list as it now stands, and whether this map is on it.
 */
export function keepEarlier(project: Project): { list: EarlierProject[]; kept: boolean } {
  const before = earlierProjects();
  if (project.trips.length === 0) return { list: before, kept: false };
  const sig = signature(project);
  if (isUntouchedPreset(sig)) return { list: before, kept: false };
  let list = [{ savedAt: Date.now(), project }, ...before.filter((entry) => signature(entry.project) !== sig)].slice(0, LIMIT);
  // Storage may be full: give up the oldest maps until the newest one fits.
  while (list.length > 0 && !write(list)) list = list.slice(0, -1);
  return { list, kept: list.length > 0 };
}

export function dropEarlier(savedAt: number): EarlierProject[] {
  const list = earlierProjects().filter((entry) => entry.savedAt !== savedAt);
  write(list);
  return list;
}
