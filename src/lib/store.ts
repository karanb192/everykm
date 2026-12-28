import { create } from 'zustand';
import {
  LIMITS,
  createStop,
  createTrip,
  flightPattern,
  growthPastLimits,
  uid,
  type LngLat,
  type Place,
  type Project,
  type Settings,
  type Stop,
  type Trip,
} from '../engine';
import type { ExportProgress } from '../render/export';
import { boot } from './boot';
import { listMaps, newMapId, readMap, rememberOpen, removeMap, writeMap, type MapSummary } from './maps';

export type Tab = 'trips' | 'style' | 'export';

export interface ExportFile {
  url: string;
  filename: string;
  bytes: number;
  format: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  frameAccurate: boolean;
  incompleteFrames: number;
}

export type ExportState =
  | { status: 'idle' }
  | { status: 'running'; progress: ExportProgress; controller: AbortController }
  | { status: 'done'; file: ExportFile }
  | { status: 'error'; message: string };

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface State {
  project: Project;
  /** Which saved map `project` is. A map that has never been edited is not in storage yet. */
  mapId: string;
  /** Every map saved in this browser, for the list on the Export tab. */
  maps: MapSummary[];
  /** True while the open map has changes the browser refused to save. */
  saveFailed: boolean;
  pauseAt: number | null;
  past: Project[];
  future: Project[];
  tab: Tab;
  expanded: Record<string, boolean>;
  focusMode: boolean;
  toast: Toast | null;
  exportState: ExportState;

  /**
   * Opens a project as a new map, leaving the one that was open as it was last saved.
   * `keep` saves the new map at once; otherwise it is saved at its first edit.
   * False when the open map could not be saved, so leaving it would lose changes.
   */
  loadProject: (project: Project, options?: { keep?: boolean }) => boolean;
  /** Opens a saved map. False when it could not be read, or the open map could not be saved first. */
  openMap: (id: string) => boolean;
  /** Deletes a saved map for good. The open map cannot be deleted. False when it could not be removed. */
  deleteMap: (id: string) => boolean;
  /** Applies an edit. False when it was refused because it would grow the map past a limit. */
  commit: (project: Project, coalesce?: string) => boolean;
  undo: () => void;
  redo: () => void;
  updateSettings: (patch: Partial<Settings>, coalesce?: string) => void;
  renameProject: (name: string) => void;

  addTrip: (trip?: Trip) => string;
  /** False when the trips were refused because they would grow the map past a limit. */
  addTrips: (trips: Trip[], replace: boolean) => boolean;
  updateTrip: (id: string, patch: Partial<Trip>, coalesce?: string) => void;
  removeTrip: (id: string) => void;
  moveTrip: (id: string, direction: -1 | 1) => void;
  duplicateTrip: (id: string) => void;
  reverseTrip: (id: string) => void;
  /** `cuts` goes with the road route of a trip that also flies: where each ground stretch after the first starts. */
  setTrack: (id: string, track: LngLat[] | null, cuts?: number[]) => void;

  addStop: (tripId: string, place: Place) => void;
  updateStop: (tripId: string, stopId: string, patch: Partial<Stop>, coalesce?: string) => void;
  removeStop: (tripId: string, stopId: string) => void;
  moveStop: (tripId: string, stopId: string, direction: -1 | 1) => void;

  setTab: (tab: Tab) => void;
  setExpanded: (tripId: string, open: boolean) => void;
  setFocusMode: (on: boolean) => void;
  showToast: (message: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
  setExportState: (state: ExportState) => void;
}

const HISTORY_LIMIT = 60;
const COALESCE_MS = 900;
let lastCoalesce = { key: '', at: 0 };
let toastId = 0;

const initial = boot();

/** Edits that move, add or remove stops invalidate a recorded route. */
function withoutTrack(trip: Trip): Trip {
  const { track: _track, trackSource: _source, trackCuts: _cuts, ...rest } = trip;
  return rest;
}

/**
 * A road route is made for the legs that were on the ground when it was asked for. Once a leg
 * changes between flight and ground, the route no longer matches the trip.
 */
function withRouteForSameFlights(before: Trip, after: Trip): Trip {
  if (!after.track || after.trackSource !== 'roads') return after;
  return flightPattern(before) === flightPattern(after) ? after : withoutTrack(after);
}

const ROUTE_DROPPED = 'Which legs fly has changed, so the road route was removed. Press Follow roads again.';

function move<T>(list: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const copy = [...list];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

/** Counts every change of the open map, so "the same map" can be told from "this map again". */
let switches = 0;

const CANNOT_LEAVE = 'This map could not be saved, so opening another one would lose your changes. Use Save JSON on the Export tab, or delete a map you no longer need, and try again.';

export const useStore = create<State>((set, get) => {
  /** Saves the open map before another takes its place. False when that failed. */
  const canLeave = (): boolean => {
    flushSave();
    if (!unsaved) return true;
    get().showToast(CANNOT_LEAVE, 'error');
    return false;
  };

  /**
   * Makes another map the open one. Undo does not reach across: the map left behind is saved
   * under its own id, and going back means opening it again.
   */
  const switchTo = (project: Project, mapId: string) => {
    switches += 1;
    lastCoalesce = { key: '', at: 0 };
    set({ project, mapId, past: [], future: [], expanded: {} });
  };

  const mapTrip = (id: string, fn: (trip: Trip) => Trip, coalesce?: string) => {
    const { project, commit } = get();
    return commit({ ...project, trips: project.trips.map((t) => (t.id === id ? fn(t) : t)) }, coalesce);
  };

  /** For edits that can change how a leg travels, which can leave a road route that no longer matches. */
  const mapTripModes = (id: string, fn: (trip: Trip) => Trip, coalesce?: string) => {
    let dropped = false;
    const saved = mapTrip(
      id,
      (t) => {
        const edited = fn(t);
        const next = withRouteForSameFlights(t, edited);
        dropped = !!edited.track && !next.track;
        return next;
      },
      coalesce,
    );
    if (saved && dropped) get().showToast(ROUTE_DROPPED, 'info');
  };

  return {
    project: initial.project,
    mapId: initial.mapId,
    maps: listMaps(),
    saveFailed: false,
    pauseAt: initial.pauseAt,
    past: [],
    future: [],
    tab: 'trips',
    expanded: {},
    focusMode: false,
    toast: null,
    exportState: { status: 'idle' },

    loadProject: (project, { keep = false } = {}) => {
      if (!canLeave()) return false;
      switchTo(project, newMapId());
      if (keep) {
        unsaved = true;
        flushSave();
      }
      return true;
    },

    openMap: (id) => {
      if (id === get().mapId) return true;
      if (!canLeave()) return false;
      const project = readMap(id);
      if (!project) {
        set({ maps: listMaps() });
        get().showToast('That map could not be read from this browser.', 'error');
        return false;
      }
      switchTo(project, id);
      rememberOpen(id);
      return true;
    },

    deleteMap: (id) => {
      if (id === get().mapId) return false;
      const gone = removeMap(id);
      set({ maps: listMaps() });
      // The room this frees may be what the open map was waiting for.
      if (gone && unsaved) flushSave();
      return gone;
    },

    commit: (project, coalesce) => {
      // Every edit passes through here, so this is the one place the limits are enforced.
      const broken = growthPastLimits(get().project, project);
      if (broken) {
        get().showToast(
          broken === 'trips' ? `A map holds ${LIMITS.maxTrips} trips at most.` : `A trip holds ${LIMITS.maxStops} stops at most.`,
          'error',
        );
        return false;
      }
      const now = Date.now();
      const merge = !!coalesce && coalesce === lastCoalesce.key && now - lastCoalesce.at < COALESCE_MS;
      lastCoalesce = { key: coalesce ?? '', at: now };
      set((s) => ({
        project,
        past: merge ? s.past : [...s.past, s.project].slice(-HISTORY_LIMIT),
        future: [],
      }));
      return true;
    },

    undo: () => {
      lastCoalesce = { key: '', at: 0 };
      set((s) => {
        const previous = s.past[s.past.length - 1];
        if (!previous) return s;
        return { project: previous, past: s.past.slice(0, -1), future: [s.project, ...s.future] };
      });
    },

    redo: () => {
      lastCoalesce = { key: '', at: 0 };
      set((s) => {
        const next = s.future[0];
        if (!next) return s;
        return { project: next, past: [...s.past, s.project], future: s.future.slice(1) };
      });
    },

    updateSettings: (patch, coalesce) => {
      const { project, commit } = get();
      commit({ ...project, settings: { ...project.settings, ...patch } }, coalesce);
    },

    renameProject: (name) => {
      const { project, commit } = get();
      commit({ ...project, name }, 'project-name');
    },

    addTrip: (trip) => {
      const { project, commit } = get();
      let next = trip;
      if (!next) {
        // New trips start from wherever most trips start, which is usually home.
        const counts = new Map<string, { stop: Stop; n: number }>();
        for (const t of project.trips) {
          const first = t.stops[0];
          if (!first) continue;
          const key = `${first.lat.toFixed(2)},${first.lng.toFixed(2)}`;
          const entry = counts.get(key) ?? { stop: first, n: 0 };
          entry.n += 1;
          counts.set(key, entry);
        }
        const home = [...counts.values()].sort((a, b) => b.n - a.n)[0]?.stop;
        next = createTrip(home ? [home] : [], 'car');
      }
      if (commit({ ...project, trips: [...project.trips, next] })) set((s) => ({ expanded: { ...s.expanded, [next.id]: true } }));
      return next.id;
    },

    addTrips: (trips, replace) => {
      const { project, commit } = get();
      return commit({ ...project, trips: replace ? trips : [...project.trips, ...trips] });
    },

    updateTrip: (id, patch, coalesce) => mapTripModes(id, (t) => ({ ...t, ...patch }), coalesce),

    removeTrip: (id) => {
      const { project, commit } = get();
      commit({ ...project, trips: project.trips.filter((t) => t.id !== id) });
    },

    moveTrip: (id, direction) => {
      const { project, commit } = get();
      const index = project.trips.findIndex((t) => t.id === id);
      const trips = move(project.trips, index, direction);
      if (trips !== project.trips) commit({ ...project, trips });
    },

    duplicateTrip: (id) => {
      const { project, commit } = get();
      const index = project.trips.findIndex((t) => t.id === id);
      if (index < 0) return;
      const source = project.trips[index];
      const copy: Trip = { ...source, id: uid('t'), stops: source.stops.map((s) => ({ ...s, id: uid('s') })) };
      const trips = [...project.trips];
      trips.splice(index + 1, 0, copy);
      commit({ ...project, trips });
    },

    reverseTrip: (id) =>
      mapTrip(id, (t) => {
        // A stop's mode describes the leg arriving at it, so modes shift by one when the order flips.
        const modes = t.stops.map((s) => s.mode);
        const stops = [...t.stops].reverse().map((s, i, all) => {
          const { mode: _mode, ...rest } = s;
          const arriving = i > 0 ? modes[all.length - i] : undefined;
          return arriving ? { ...rest, mode: arriving } : rest;
        });
        const reversed: Trip = { ...t, stops };
        if (t.track) reversed.track = [...t.track].reverse();
        if (t.track && t.trackCuts) reversed.trackCuts = t.trackCuts.map((cut) => t.track!.length - cut).reverse();
        return reversed;
      }),

    setTrack: (id, track, cuts) =>
      mapTrip(id, (t) => (track ? { ...withoutTrack(t), track, trackSource: 'roads', ...(cuts ? { trackCuts: cuts } : {}) } : withoutTrack(t))),

    addStop: (tripId, place) => mapTrip(tripId, (t) => ({ ...withoutTrack(t), stops: [...t.stops, createStop(place)] })),

    updateStop: (tripId, stopId, patch, coalesce) =>
      mapTripModes(
        tripId,
        (t) => {
          const moved = patch.lat !== undefined || patch.lng !== undefined;
          const base = moved ? withoutTrack(t) : t;
          return {
            ...base,
            stops: t.stops.map((s) => {
              if (s.id !== stopId) return s;
              const next = { ...s, ...patch };
              if ('mode' in patch && patch.mode === undefined) delete next.mode;
              return next;
            }),
          };
        },
        coalesce,
      ),

    removeStop: (tripId, stopId) =>
      mapTrip(tripId, (t) => ({ ...withoutTrack(t), stops: t.stops.filter((s) => s.id !== stopId) })),

    moveStop: (tripId, stopId, direction) =>
      mapTrip(tripId, (t) => {
        const index = t.stops.findIndex((s) => s.id === stopId);
        const stops = move(t.stops, index, direction);
        return stops === t.stops ? t : { ...withoutTrack(t), stops };
      }),

    setTab: (tab) => set({ tab }),
    setExpanded: (tripId, open) => set((s) => ({ expanded: { ...s.expanded, [tripId]: open } })),
    setFocusMode: (focusMode) => set({ focusMode }),
    showToast: (message, tone = 'info') => {
      const id = ++toastId;
      set({ toast: { id, message, tone } });
      setTimeout(() => get().dismissToast(id), tone === 'error' ? 6000 : 3200);
    },
    dismissToast: (id) => set((s) => (s.toast?.id === id ? { toast: null } : s)),
    setExportState: (exportState) => set({ exportState }),
  };
});

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let unsaved = false;
let warnedAboutStorage = false;

/**
 * Writes the open map to local storage now. Called on a short delay and whenever the page is
 * hidden. `unsaved` stays true after a refused write, so the next change tries again and the
 * app knows not to leave this map.
 */
export function flushSave(): void {
  clearTimeout(saveTimer);
  if (!unsaved) return;
  const { project, mapId, maps, showToast } = useStore.getState();
  const savedAt = Date.now();
  if (writeMap(mapId, project, savedAt)) {
    unsaved = false;
    warnedAboutStorage = false;
    rememberOpen(mapId);
    if (useStore.getState().saveFailed) useStore.setState({ saveFailed: false });
    const known = maps.find((map) => map.id === mapId);
    const summary: MapSummary = { id: mapId, name: project.name.trim() || 'My travel recap', trips: project.trips.length, savedAt: known && known.savedAt === 0 ? 0 : savedAt };
    useStore.setState({ maps: [summary, ...maps.filter((map) => map.id !== mapId)].sort((a, b) => b.savedAt - a.savedAt) });
    return;
  }
  // The flag stays up until a save succeeds, so one passing message is not the only sign.
  useStore.setState({ saveFailed: true });
  if (!warnedAboutStorage) {
    warnedAboutStorage = true;
    showToast('Your browser would not save this map. Use Save JSON on the Export tab to keep a copy, or delete a map you no longer need.', 'error');
  }
}

/**
 * Call before waiting on a lookup, a file or an upload. The check it returns is false once
 * another map has been opened, so a result that arrives late is not applied to the wrong map.
 * Coming back to the first map does not make it true again: whoever came back has moved on,
 * and may already have asked for the same thing a second time.
 */
export function onThisMap(): () => boolean {
  const started = switches;
  return () => switches === started;
}

export const OTHER_MAP_NOW = 'You opened another map while this was loading, so nothing was changed.';

useStore.subscribe((state, previous) => {
  if (state.project === previous.project) return;
  // Opening another map is not an edit of it.
  if (state.mapId !== previous.mapId) return;
  unsaved = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
});

if (typeof window !== 'undefined') {
  // The delayed save would be lost if the tab closed inside the delay.
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
  if (initial.notice) setTimeout(() => useStore.getState().showToast(initial.notice!, 'error'), 600);
}
