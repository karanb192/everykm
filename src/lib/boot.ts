import { LINK_LIMITS, decodeProject, encodeLink, type Project } from '../engine';
import { PRESETS, globeHubPreset } from '../presets';
import { lastOpenId, listMaps, newMapId, readMap } from './maps';

export interface BootOptions {
  project: Project;
  /** The saved map this is, or a fresh id for a map that has not been saved yet. */
  mapId: string;
  /** Progress (0..1) to pause at, from `?t=`. Used for screenshots and deep links to a moment. */
  pauseAt: number | null;
  /** Something the user should be told once the app is up. */
  notice: string | null;
}

function projectFromHash(): Project | null {
  const hash = window.location.hash.match(/[#&]p=([^&]+)/);
  // Percent-escapes can triple the length. Anything longer is not worth unescaping.
  if (!hash || hash[1].length > LINK_LIMITS.encodedChars * 3) return null;
  try {
    // decodeURIComponent throws on a truncated percent escape such as "#p=%".
    return decodeProject(decodeURIComponent(hash[1]));
  } catch {
    return null;
  }
}

/**
 * Picks the opening project: `?preset=`, then a share link, then saved work, then Preset 1.
 * A preset or a link opens as a new map of its own, so it never replaces a saved one.
 */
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
    return { project: preset.build(), mapId: newMapId(), pauseAt, notice: null };
  }

  if (/[#&]p=/.test(window.location.hash)) {
    const shared = projectFromHash();
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (shared) return { project: shared, mapId: newMapId(), pauseAt, notice: null };
    return { ...savedOrFirst(), pauseAt, notice: 'That share link is damaged or incomplete, so it could not be opened.' };
  }

  return { ...savedOrFirst(), pauseAt, notice: null };
}

/** The map that was open last, or failing that the newest one that can still be read. */
function savedOrFirst(): Pick<BootOptions, 'project' | 'mapId'> {
  const remembered = lastOpenId();
  for (const id of [remembered, ...listMaps().map((map) => map.id)]) {
    if (id === null) continue;
    // An emptied map is still the user's map: it is restored instead of bringing the demo back.
    const project = readMap(id);
    if (project) return { project, mapId: id };
  }
  return { project: globeHubPreset(), mapId: newMapId() };
}

/** Null when the map is too big for a link this app would open again. */
export function shareUrl(project: Project): string | null {
  const encoded = encodeLink(project);
  return encoded === null ? null : `${window.location.origin}${window.location.pathname}#p=${encoded}`;
}
