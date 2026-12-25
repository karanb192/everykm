import { decodeProject, encodeProject, normalizeProject, type Project } from '../engine';
import { PRESETS, globeHubPreset } from '../presets';
import { keepEarlier } from './previous';

const STORAGE_KEY = 'everykm.project.v1';

export interface BootOptions {
  project: Project;
  /** Progress (0..1) to pause at, from `?t=`. Used for screenshots and deep links to a moment. */
  pauseAt: number | null;
  /** Something the user should be told once the app is up. */
  notice: string | null;
  noticeTone: 'info' | 'error';
}

const KEPT = 'Your own map is kept. Find it on the Export tab under Earlier maps.';

/** A link replaces the saved map as soon as the first edit autosaves, so the saved one is kept first. */
function keepSavedMap(): string | null {
  const saved = savedProject();
  if (!saved) return null;
  return keepEarlier(saved).kept ? KEPT : null;
}

/** Share links longer than this are not decoded. A full year of road tracks is a few thousand characters. */
const MAX_SHARE_LENGTH = 400_000;

function projectFromHash(): Project | null {
  const hash = window.location.hash.match(/[#&]p=([^&]+)/);
  if (!hash || hash[1].length > MAX_SHARE_LENGTH) return null;
  try {
    // decodeURIComponent throws on a truncated percent escape such as "#p=%".
    return decodeProject(decodeURIComponent(hash[1]));
  } catch {
    return null;
  }
}

/** Picks the opening project: `?preset=`, then a share link, then saved work, then Preset 1. */
export function boot(): BootOptions {
  const params = new URLSearchParams(window.location.search);
  const t = params.get('t');
  const pauseAt = t !== null && t !== '' && Number.isFinite(Number(t)) ? Math.min(1, Math.max(0, Number(t))) : null;

  const preset = PRESETS.find((p) => p.id === params.get('preset'));
  if (preset) {
    // The preset is applied once. Left in the URL it would wipe saved edits on every reload.
    params.delete('preset');
    const query = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
    return { project: preset.build(), pauseAt, notice: keepSavedMap(), noticeTone: 'info' };
  }

  if (/[#&]p=/.test(window.location.hash)) {
    const shared = projectFromHash();
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (shared) return { project: shared, pauseAt, notice: keepSavedMap(), noticeTone: 'info' };
    return {
      project: savedProject() ?? globeHubPreset(),
      pauseAt,
      notice: 'That share link is damaged or incomplete, so it could not be opened.',
      noticeTone: 'error',
    };
  }

  return { project: savedProject() ?? globeHubPreset(), pauseAt, notice: null, noticeTone: 'info' };
}

function savedProject(): Project | null {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    // An emptied project is still the user's project: restore it instead of bringing the demo back.
    return saved ? normalizeProject(JSON.parse(saved)) : null;
  } catch {
    return null;
  }
}

/** Returns false when the browser refused the write, for example because storage is full. */
export function saveProject(project: Project): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    return true;
  } catch {
    return false;
  }
}

export function shareUrl(project: Project): string {
  return `${window.location.origin}${window.location.pathname}#p=${encodeProject(project)}`;
}
