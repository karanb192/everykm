import { createProject, createStop, decodePolyline, uid, type Place, type Project, type TransportMode, type Trip } from '../engine';
import { resolvePlace } from '../lib/places';
import terrainTracks from './terrain-tracks.json';
import terrainTrips from './terrain-trips.json';

function place(name: string, displayName = name): Place {
  const hit = resolvePlace(name);
  if (!hit) throw new Error(`Preset place missing from the bundled dataset: ${name}`);
  return { ...hit, name: displayName };
}

function trip(mode: TransportMode, names: string[], title?: string): Trip {
  const t: Trip = { id: uid('t'), mode, stops: names.map((n) => createStop(place(n))) };
  if (title) t.title = title;
  return t;
}

/** Reel-style hub recap: every trip fans out from home on a satellite globe. */
export function globeHubPreset(): Project {
  const hub = 'Delhi';
  const spokes: Array<[TransportMode, string]> = [
    ['motorcycle', 'Rishikesh'],
    ['train', 'Varanasi'],
    ['plane', 'Mumbai'],
    ['car', 'Kasol'],
    ['plane', 'Kathmandu'],
    ['plane', 'Nagaland'],
    ['plane', 'Goa'],
    ['plane', 'Leh'],
    ['train', 'Udaipur'],
    ['plane', 'Kochi'],
  ];
  return createProject(
    spokes.map(([mode, to]) => trip(mode, [hub, to])),
    {
      mapStyle: 'satellite-globe',
      globe: true,
      aspect: '9:16',
      duration: 26,
      palette: 'neon-prism',
      lineWidth: 5,
      glow: 0.65,
      arc: 0.65,
      cameraMode: 'follow',
      pitch: 44,
      orbit: 22,
      showTripCard: false,
      showCountryReveal: true,
      marker: 'vehicle',
      endCardStyle: 'glass',
      endStats: ['places', 'countries'],
      title: '2026 TRAVEL RECAP',
      year: '2026',
    },
    '2026 Globe Hub Recap',
  );
}

/** Reel-style trip-by-trip recap on dark terrain, following real roads. */
export function terrainTripsPreset(): Project {
  const tracks = terrainTracks as Record<string, string>;
  const trips = (terrainTrips as Array<{ id: string; title: string; mode: TransportMode; stops: string[] }>).map((def) => {
    const t = trip(def.mode, def.stops, def.title);
    const encoded = tracks[def.id];
    if (encoded) {
      t.track = decodePolyline(encoded);
      t.trackSource = 'roads';
    }
    return t;
  });
  return createProject(
    trips,
    {
      mapStyle: 'dark-terrain',
      globe: false,
      aspect: '9:16',
      duration: 30,
      palette: 'neon-prism',
      lineWidth: 7,
      glow: 0.9,
      arc: 0.5,
      cameraMode: 'follow',
      pitch: 0,
      orbit: 0,
      terrain3d: false,
      showTripCard: true,
      showCountryReveal: false,
      marker: 'avatar',
      endCardStyle: 'dark',
      endStats: ['trips', 'places', 'regions'],
      title: 'MY 2026, MAPPED',
      year: '2026',
    },
    'Trip-by-Trip Dark Terrain',
  );
}

export interface PresetInfo {
  id: 'globe' | 'terrain';
  name: string;
  tagline: string;
  build: () => Project;
}

export const PRESETS: PresetInfo[] = [
  { id: 'globe', name: 'Globe Hub Recap', tagline: 'Satellite globe, arcs fanning out from home', build: globeHubPreset },
  { id: 'terrain', name: 'Trip-by-Trip Terrain', tagline: 'Dark terrain, one trip at a time, live km', build: terrainTripsPreset },
];
