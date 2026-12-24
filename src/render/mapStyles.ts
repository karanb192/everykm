import type { ExpressionSpecification, LayerSpecification, SourceSpecification, StyleSpecification } from 'maplibre-gl';
import type { MapStyleId, Settings } from '../engine';

export interface HudTheme {
  dark: boolean;
  text: string;
  subtext: string;
  textShadow: string;
  /** RGB of the gradient laid under HUD text for legibility. */
  scrim: [number, number, number];
  scrimAlpha: number;
  /** Additive glow looks neon on dark maps and washes out on light ones. */
  additiveGlow: boolean;
  casing: string;
}

const DARK_THEME: HudTheme = {
  dark: true,
  text: '#ffffff',
  subtext: 'rgba(255,255,255,0.82)',
  textShadow: 'rgba(0,0,0,0.6)',
  scrim: [4, 6, 10],
  scrimAlpha: 0.55,
  additiveGlow: true,
  casing: 'rgba(0,0,0,0.38)',
};

const LIGHT_THEME: HudTheme = {
  dark: false,
  text: '#0b1220',
  subtext: 'rgba(11,18,32,0.72)',
  textShadow: 'rgba(255,255,255,0.9)',
  scrim: [248, 250, 252],
  scrimAlpha: 0.7,
  additiveGlow: false,
  casing: 'rgba(15,23,42,0.4)',
};

export interface MapStyleInfo {
  id: MapStyleId;
  name: string;
  blurb: string;
  globeByDefault: boolean;
  theme: HudTheme;
  credit: string;
  /** CSS gradient used as a thumbnail in the style picker. */
  swatch: string;
}

export const MAP_STYLE_INFO: Record<MapStyleId, MapStyleInfo> = {
  'satellite-globe': {
    id: 'satellite-globe',
    name: '3D Satellite Globe',
    blurb: 'Esri World Imagery on a globe with atmosphere',
    globeByDefault: true,
    theme: DARK_THEME,
    credit: 'Imagery © Esri, Maxar, Earthstar Geographics',
    swatch: 'radial-gradient(circle at 35% 30%, #5d7f4a 0%, #2f5d3a 30%, #173a5c 62%, #050b16 100%)',
  },
  'dark-terrain': {
    id: 'dark-terrain',
    name: 'Dark Terrain',
    blurb: 'Dark relief from open elevation data, crisp vector water',
    globeByDefault: false,
    theme: DARK_THEME,
    credit: '© OpenStreetMap contributors · OpenFreeMap · Terrain: Mapzen, AWS Open Data',
    swatch: 'linear-gradient(135deg, #0b0d10 0%, #2c2a24 38%, #6b6257 52%, #1a1c1e 66%, #0a0c0f 100%)',
  },
  'light-atlas': {
    id: 'light-atlas',
    name: 'Classic Atlas',
    blurb: 'Clean, light vector atlas with soft relief',
    globeByDefault: false,
    theme: LIGHT_THEME,
    credit: '© OpenStreetMap contributors · OpenFreeMap · Terrain: Mapzen, AWS Open Data',
    swatch: 'linear-gradient(135deg, #f4f1ea 0%, #e6efe2 40%, #cfe3f1 70%, #b9d7ee 100%)',
  },
};

type StyleSettings = Pick<Settings, 'mapStyle' | 'globe' | 'terrain3d' | 'terrainExaggeration' | 'showMapLabels'>;

/** Changes whenever the MapLibre style has to be rebuilt. Terrain height alone does not need a rebuild. */
export function styleKey(s: StyleSettings, fade: boolean): string {
  return [s.mapStyle, s.globe, s.terrain3d, s.showMapLabels, fade].join('|');
}

/** Id of the DEM source that drives the 3D terrain mesh. */
export const TERRAIN_SOURCE = 'terrain';

// Every source below is free to use without an API key. OpenFreeMap serves OpenStreetMap data
// in the OpenMapTiles schema; elevation is the Mapzen Terrarium set on AWS Open Data.
const OPENFREEMAP = 'https://tiles.openfreemap.org';

const vectorSource = (): SourceSpecification => ({
  type: 'vector',
  url: `${OPENFREEMAP}/planet`,
  attribution:
    '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});

const dem = (): SourceSpecification => ({
  type: 'raster-dem',
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 12,
  attribution: 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen, AWS Open Data</a>',
});

const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
const POLYGON: ExpressionSpecification = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const LINE: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];

interface Ink {
  text: string;
  faint: string;
  halo: string;
  border: string;
  subBorder: string;
}

const LIGHT_INK: Ink = { text: '#2b3440', faint: '#5b6673', halo: 'rgba(255,255,255,0.92)', border: '#a79c90', subBorder: '#c9c0b4' };
const DARK_INK: Ink = { text: '#ffffff', faint: 'rgba(255,255,255,0.78)', halo: 'rgba(0,0,0,0.78)', border: 'rgba(255,255,255,0.34)', subBorder: 'rgba(255,255,255,0.16)' };

/** Country and state lines. Disputed and maritime segments are left out on purpose. */
function borderLayers(ink: Ink): LayerSpecification[] {
  return [
    {
      id: 'border-state',
      type: 'line',
      source: 'osm',
      'source-layer': 'boundary',
      minzoom: 4,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]],
      paint: { 'line-color': ink.subBorder, 'line-width': 1, 'line-dasharray': [3, 2] },
    },
    {
      id: 'border-country',
      type: 'line',
      source: 'osm',
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': ink.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.8, 7, 1.6] },
    },
  ];
}

function labelLayers(ink: Ink): LayerSpecification[] {
  const paint = (color: string) => ({ 'text-color': color, 'text-halo-color': ink.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.4 });
  return [
    {
      id: 'label-town',
      type: 'symbol',
      source: 'osm',
      'source-layer': 'place',
      minzoom: 7,
      filter: ['==', ['get', 'class'], 'town'],
      layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'symbol-sort-key': ['get', 'rank'], 'text-max-width': 8 },
      paint: paint(ink.faint),
    },
    {
      id: 'label-city',
      type: 'symbol',
      source: 'osm',
      'source-layer': 'place',
      minzoom: 3.5,
      filter: ['all', ['==', ['get', 'class'], 'city'], ['<=', ['coalesce', ['get', 'rank'], 9], ['step', ['zoom'], 2, 5, 5, 6.5, 12]]],
      layout: {
        'text-field': NAME,
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 3.5, 11, 8, 15],
        'symbol-sort-key': ['get', 'rank'],
        'text-max-width': 8,
      },
      paint: paint(ink.text),
    },
    {
      id: 'label-state',
      type: 'symbol',
      source: 'osm',
      'source-layer': 'place',
      minzoom: 4.5,
      maxzoom: 9,
      filter: ['==', ['get', 'class'], 'state'],
      layout: {
        'text-field': NAME,
        'text-font': ['Noto Sans Italic'],
        'text-size': 11.5,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
        'text-max-width': 7,
      },
      paint: paint(ink.faint),
    },
    {
      id: 'label-country',
      type: 'symbol',
      source: 'osm',
      'source-layer': 'place',
      maxzoom: 8,
      filter: ['==', ['get', 'class'], 'country'],
      layout: {
        'text-field': NAME,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 1.5, 11, 6, 19],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.14,
        'symbol-sort-key': ['get', 'rank'],
        'text-max-width': 7,
      },
      paint: paint(ink.text),
    },
  ];
}

/**
 * Builds a complete MapLibre style from free, key-less tile sources.
 * `fade` is turned off during export so every stepped frame shows fully opaque tiles.
 */
export function buildMapStyle(s: StyleSettings, fade: boolean): StyleSpecification {
  const fadeMs = fade ? 180 : 0;
  const sources: Record<string, SourceSpecification> = {};
  const layers: LayerSpecification[] = [];
  let sky: StyleSpecification['sky'];

  if (s.mapStyle === 'satellite-globe') {
    sources.base = {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      // Half-size tiles make MapLibre fetch one zoom deeper, which keeps imagery sharp at 1080p.
      tileSize: 128,
      maxzoom: 18,
      attribution: 'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics',
    };
    layers.push(
      { id: 'background', type: 'background', paint: { 'background-color': '#071019' } },
      {
        id: 'base',
        type: 'raster',
        source: 'base',
        paint: { 'raster-fade-duration': fadeMs, 'raster-saturation': 0.1, 'raster-contrast': 0.08 },
      },
    );
    if (s.showMapLabels) {
      sources.osm = vectorSource();
      layers.push(...borderLayers(DARK_INK), ...labelLayers(DARK_INK));
    }
    sky = {
      'sky-color': '#0a1226',
      'horizon-color': '#6f9be0',
      'fog-color': '#9dbcf0',
      'sky-horizon-blend': 0.5,
      'horizon-fog-blend': 0.5,
      'fog-ground-blend': 0.2,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.55, 3.5, 0.5, 5.5, 0.22, 7.5, 0],
    };
  } else if (s.mapStyle === 'dark-terrain') {
    sources.osm = vectorSource();
    sources.relief = dem();
    layers.push(
      { id: 'background', type: 'background', paint: { 'background-color': '#0b0e11' } },
      {
        id: 'relief-color',
        type: 'color-relief',
        source: 'relief',
        paint: {
          'color-relief-opacity': 1,
          'color-relief-color': [
            'interpolate',
            ['linear'],
            ['elevation'],
            -6000, '#04070b',
            -200, '#070b10',
            0, '#0d1512',
            250, '#141d17',
            900, '#1e271b',
            1800, '#2f3021',
            2800, '#463e2f',
            3800, '#63584a',
            4700, '#8d857b',
            5400, '#d9d9dc',
            7000, '#ffffff',
          ],
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'relief',
        paint: {
          'hillshade-exaggeration': 0.9,
          'hillshade-illumination-direction': 315,
          'hillshade-shadow-color': '#000000',
          'hillshade-highlight-color': 'rgba(255, 241, 222, 0.5)',
          'hillshade-accent-color': '#05070a',
        },
      },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', filter: POLYGON, paint: { 'fill-color': '#06090e', 'fill-opacity': 0.9 } },
      {
        id: 'waterway',
        type: 'line',
        source: 'osm',
        'source-layer': 'waterway',
        minzoom: 6,
        filter: ['all', LINE, ['==', ['get', 'class'], 'river']],
        paint: { 'line-color': 'rgba(96, 128, 160, 0.28)', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.5, 11, 1.6] },
      },
    );
    if (s.showMapLabels) layers.push(...borderLayers(DARK_INK), ...labelLayers(DARK_INK));
    sky = { 'sky-color': '#05070b', 'horizon-color': '#151a24', 'fog-color': '#0b0e13', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.8, 'fog-ground-blend': 0.6, 'atmosphere-blend': 0.4 };
  } else {
    sources.osm = vectorSource();
    sources.relief = dem();
    layers.push(
      { id: 'background', type: 'background', paint: { 'background-color': '#f3efe6' } },
      {
        id: 'landcover-green',
        type: 'fill',
        source: 'osm',
        'source-layer': 'landcover',
        filter: ['all', POLYGON, ['match', ['get', 'class'], ['wood', 'grass', 'farmland'], true, false]],
        paint: { 'fill-color': ['match', ['get', 'class'], 'wood', '#d3e3c6', 'grass', '#deead2', '#ebeedd'], 'fill-opacity': 0.75 },
      },
      {
        id: 'landcover-pale',
        type: 'fill',
        source: 'osm',
        'source-layer': 'landcover',
        filter: ['all', POLYGON, ['match', ['get', 'class'], ['ice', 'sand'], true, false]],
        paint: { 'fill-color': ['match', ['get', 'class'], 'ice', '#ffffff', '#f2e9cf'], 'fill-opacity': 0.85 },
      },
      { id: 'park', type: 'fill', source: 'osm', 'source-layer': 'park', filter: POLYGON, paint: { 'fill-color': '#cfe3c1', 'fill-opacity': 0.45 } },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'relief',
        paint: {
          'hillshade-exaggeration': 0.42,
          'hillshade-shadow-color': '#6d6252',
          'hillshade-highlight-color': 'rgba(255,255,255,0.75)',
          'hillshade-accent-color': '#8a7d68',
        },
      },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', filter: POLYGON, paint: { 'fill-color': '#b6d8ee' } },
      {
        id: 'waterway',
        type: 'line',
        source: 'osm',
        'source-layer': 'waterway',
        minzoom: 5,
        filter: ['all', LINE, ['==', ['get', 'class'], 'river']],
        paint: { 'line-color': '#a3cde8', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 11, 2.2] },
      },
      {
        id: 'road-casing',
        type: 'line',
        source: 'osm',
        'source-layer': 'transportation',
        minzoom: 5,
        filter: ['all', LINE, ['match', ['get', 'class'], ['motorway', 'trunk'], true, false]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#d9cdb8', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 10, 4] },
      },
      {
        id: 'road',
        type: 'line',
        source: 'osm',
        'source-layer': 'transportation',
        minzoom: 5,
        filter: ['all', LINE, ['match', ['get', 'class'], ['motorway', 'trunk'], true, false]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#fffdf8', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.4, 10, 2.4] },
      },
      ...borderLayers(LIGHT_INK),
    );
    if (s.showMapLabels) layers.push(...labelLayers(LIGHT_INK));
    sky = { 'sky-color': '#b7d3f2', 'horizon-color': '#e6f0fa', 'fog-color': '#f2f5f8', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.8, 'fog-ground-blend': 0.6, 'atmosphere-blend': 0.5 };
  }

  const style: StyleSpecification = {
    version: 8,
    name: MAP_STYLE_INFO[s.mapStyle].name,
    projection: { type: s.globe ? 'globe' : 'mercator' },
    glyphs: `${OPENFREEMAP}/fonts/{fontstack}/{range}.pbf`,
    sources,
    layers,
    sky,
    light: { anchor: 'map', position: [1.5, 90, 80] },
  };
  if (s.terrain3d) {
    // A second DEM source for the 3D mesh: sharing one with hillshade causes visible seams.
    style.sources[TERRAIN_SOURCE] = dem();
    style.terrain = { source: TERRAIN_SOURCE, exaggeration: s.terrainExaggeration };
  }
  return style;
}
