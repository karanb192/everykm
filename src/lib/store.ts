import { create } from 'zustand';
import {
  createStop,
  createTrip,
  uid,
  type LngLat,
  type Place,
  type Project,
  type Settings,
  type Stop,
  type Trip,
} from '../engine';
import type { ExportProgress } from '../render/export';
import { boot, saveProject } from './boot';
import { dropEarlier, earlierProjects, keepEarlier, saveMakingRoom, swapEarlier, type EarlierProject, type Kept } from './previous';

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
  pauseAt: number | null;
  past: Project[];
  future: Project[];
  tab: Tab;
  expanded: Record<string, boolean>;
  focusMode: boolean;
  toast: Toast | null;
  exportState: ExportState;
  /** Maps that were replaced as a whole and can be opened again. */
  earlier: EarlierProject[];

  loadProject: (project: Project) => void;
  /** Opens an earlier map. False when the map it replaced could not be kept in its place. */
  openEarlier: (savedAt: number) => boolean;
  /** Deletes an earlier map for good. */
  removeEarlier: (savedAt: number) => void;
  commit: (project: Project, coalesce?: string) => void;
  undo: () => void;
  redo: () => void;
  updateSettings: (patch: Partial<Settings>, coalesce?: string) => void;
  renameProject: (name: string) => void;

  addTrip: (trip?: Trip) => string;
  /** Returns true when replacing the trips kept the old map as an earlier map. */
  addTrips: (trips: Trip[], replace: boolean) => boolean;
  updateTrip: (id: string, patch: Partial<Trip>, coalesce?: string) => void;
  removeTrip: (id: string) => void;
  moveTrip: (id: string, direction: -1 | 1) => void;
  duplicateTrip: (id: string) => void;
  reverseTrip: (id: string) => void;
  setTrack: (id: string, track: LngLat[] | null) => void;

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
  const { track: _track, trackSource: _source, ...rest } = trip;
  return rest;
}

function move<T>(list: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const copy = [...list];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

const NOT_KEPT = 'This device is out of storage, so the map you had open could not be kept as an earlier map. Undo still brings it back for now.';

export const useStore = create<State>((set, get) => {
  /** Records the outcome of keeping a replaced map and says so when it could not be kept. */
  const noteKept = (result: Kept): Kept => {
    set({ earlier: result.list });
    if (result.needed && !result.kept) get().showToast(NOT_KEPT, 'error');
    return result;
  };
  const mapTrip = (id: string, fn: (trip: Trip) => Trip, coalesce?: string) => {
    const { project, commit } = get();
    commit({ ...project, trips: project.trips.map((t) => (t.id === id ? fn(t) : t)) }, coalesce);
  };

  return {
    project: initial.project,
    pauseAt: initial.pauseAt,
    past: [],
    future: [],
    tab: 'trips',
    expanded: {},
    focusMode: false,
    toast: null,
    exportState: { status: 'idle' },
    earlier: earlierProjects(),

    loadProject: (project) => {
      lastCoalesce = { key: '', at: 0 };
      noteKept(keepEarlier(get().project));
      set((s) => ({ project, past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [], expanded: {} }));
    },

    openEarlier: (savedAt) => {
      const entry = get().earlier.find((e) => e.savedAt === savedAt);
      if (!entry) return true;
      lastCoalesce = { key: '', at: 0 };
      const result = swapEarlier(savedAt, get().project);
      set((s) => ({ project: entry.project, past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [], expanded: {}, earlier: result.list }));
      return result.kept || !result.needed;
    },

    removeEarlier: (savedAt) => set({ earlier: dropEarlier(savedAt) }),

    commit: (project, coalesce) => {
      const now = Date.now();
      const merge = !!coalesce && coalesce === lastCoalesce.key && now - lastCoalesce.at < COALESCE_MS;
      lastCoalesce = { key: coalesce ?? '', at: now };
      set((s) => ({
        project,
        past: merge ? s.past : [...s.past, s.project].slice(-HISTORY_LIMIT),
        future: [],
      }));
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
      commit({ ...project, trips: [...project.trips, next] });
      set((s) => ({ expanded: { ...s.expanded, [next.id]: true } }));
      return next.id;
    },

    addTrips: (trips, replace) => {
      const { project, commit } = get();
      const kept = replace && noteKept(keepEarlier(project)).kept;
      commit({ ...project, trips: replace ? trips : [...project.trips, ...trips] });
      return kept;
    },

    updateTrip: (id, patch, coalesce) => mapTrip(id, (t) => ({ ...t, ...patch }), coalesce),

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
        return reversed;
      }),

    setTrack: (id, track) =>
      mapTrip(id, (t) => (track ? { ...t, track, trackSource: 'roads' } : withoutTrack(t))),

    addStop: (tripId, place) => mapTrip(tripId, (t) => ({ ...withoutTrack(t), stops: [...t.stops, createStop(place)] })),

    updateStop: (tripId, stopId, patch, coalesce) =>
      mapTrip(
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
let replacesSaved = initial.replacesSaved;

/** Writes the project to local storage now. Called on a short delay and whenever the page is hidden. */
export function flushSave(): void {
  clearTimeout(saveTimer);
  if (!unsaved) return;
  unsaved = false;
  const { project, showToast } = useStore.getState();
  if (replacesSaved) {
    // A link or a preset was opened over saved work, and this write is the one that overwrites it.
    const result = keepEarlier(replacesSaved);
    replacesSaved = null;
    useStore.setState({ earlier: result.list });
    if (result.kept) showToast('The map you had saved is kept. Find it on the Export tab under Earlier maps.');
    else if (result.needed) showToast(NOT_KEPT, 'error');
  }
  const { saved, list } = saveMakingRoom(() => saveProject(project));
  if (list.length !== useStore.getState().earlier.length) useStore.setState({ earlier: list });
  if (!saved && !warnedAboutStorage) {
    warnedAboutStorage = true;
    showToast('Your browser would not save this project. Use Save JSON on the Export tab to keep a copy.', 'error');
  }
}

useStore.subscribe((state, previous) => {
  if (state.project === previous.project) return;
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
