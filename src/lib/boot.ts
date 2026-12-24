import { decodeProject, encodeProject, normalizeProject, type Project } from '../engine';
import { PRESETS, globeHubPreset } from '../presets';

const STORAGE_KEY = 'routereel.project.v1';

export interface BootOptions {
  project: Project;
  /** Progress (0..1) to pause at, from `?t=`. Used for screenshots and deep links to a moment. */
  pauseAt: number | null;
}

/** Picks the opening project: `?preset=`, then a share link, then saved work, then Preset 1. */
export function boot(): BootOptions {
  const params = new URLSearchParams(window.location.search);
  const t = params.get('t');
  const pauseAt = t !== null && Number.isFinite(Number(t)) ? Math.min(1, Math.max(0, Number(t))) : null;

  const preset = PRESETS.find((p) => p.id === params.get('preset'));
  if (preset) return { project: preset.build(), pauseAt };

  const hash = window.location.hash.match(/[#&]p=([^&]+)/);
  if (hash) {
    const shared = decodeProject(decodeURIComponent(hash[1]));
    if (shared) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      return { project: shared, pauseAt };
    }
  }

  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const project = normalizeProject(JSON.parse(saved));
      if (project.trips.length > 0) return { project, pauseAt };
    }
  } catch {
    // Corrupt or unavailable storage: fall through to the default preset.
  }
  return { project: globeHubPreset(), pauseAt };
}

export function saveProject(project: Project): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
  } catch {
    // Storage can be full or disabled; the session still works.
  }
}

export function shareUrl(project: Project): string {
  return `${window.location.origin}${window.location.pathname}#p=${encodeProject(project)}`;
}
