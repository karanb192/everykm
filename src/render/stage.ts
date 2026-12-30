import maplibregl, { LngLat as MapLngLat, type Map as MapLibreMap } from 'maplibre-gl';
import {
  buildTimeline,
  cameraAt,
  clamp,
  compileItinerary,
  hudLayout,
  MAP_SCALE,
  mercatorX,
  mercatorY,
  sampleTimeline,
  type CompiledItinerary,
  type HudLayout,
  type Project,
  type Timeline,
  type TimelineState,
} from '../engine';
import type { AssetStore } from './assets';
import { drawBackdrop } from './backdrop';
import { clearTextCache, drawHud, type ScreenPoint } from './hud';
import { buildMapStyle, MAP_STYLE_INFO, styleKey, TERRAIN_SOURCE } from './mapStyles';

const RAD = Math.PI / 180;
/** Points closer to the camera plane than this fraction of the view distance are treated as hidden. */
const NEAR_PLANE = 0.06;
const RASTER_FADE_MS = 180;

const MAX_TILE_RETRIES = 2;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface TileErrorData {
  sourceId?: string;
  tile?: { tileID?: { key?: string | number } };
  error?: { status?: number };
}

export interface FrameRender {
  /** Every tile request for the frame finished before the timeout. */
  settled: boolean;
  /** Tile downloads that still failed after retries. */
  failedTiles: number;
  cancelled: boolean;
}

export interface StageOptions {
  assets: AssetStore;
  countryName: (code: string) => string;
}

/**
 * Owns the MapLibre map and the 2D overlay canvases, and turns (project, time) into pixels.
 * The map is laid out at half the export resolution and scaled by its pixel ratio, so the
 * preview and the exported video frame the scene identically.
 */
export class Stage {
  readonly element: HTMLDivElement;
  readonly map: MapLibreMap;
  private readonly backdrop: HTMLCanvasElement;
  private readonly hud: HTMLCanvasElement;
  private readonly assets: AssetStore;
  private readonly countryName: (code: string) => string;
  private readonly unsubscribeAssets: () => void;

  private project: Project;
  private pendingProject: Project | null = null;
  private itinerary: CompiledItinerary;
  private timeline: Timeline;
  private state: TimelineState;
  private layout: HudLayout;
  private time = 0;
  private appliedStyle = '';
  private previewRatio = 1;
  private exporting = false;
  private destroyed = false;
  private timeBeforeExport = 0;
  /** Keys of tiles whose download failed, by source. A 404 is not a failure: the provider has no tile there. */
  private failedTiles = new Map<string, Set<string>>();
  /** Failed tiles that could not be retried. They count against every later frame of an export. */
  private unrecoverableTiles = 0;
  tileErrors = 0;

  constructor(host: HTMLElement, project: Project, options: StageOptions) {
    this.assets = options.assets;
    this.countryName = options.countryName;
    this.project = project;
    this.itinerary = compileItinerary(project);
    this.timeline = buildTimeline(this.itinerary, project.settings);
    this.state = sampleTimeline(this.timeline, this.itinerary, 0);
    this.layout = hudLayout(project.settings);

    this.element = document.createElement('div');
    this.element.style.cssText = 'position:relative;overflow:hidden;background:#05070a;transform-origin:0 0;';
    const layer = 'position:absolute;inset:0;width:100%;height:100%;';
    this.backdrop = document.createElement('canvas');
    this.backdrop.style.cssText = layer;
    const mapContainer = document.createElement('div');
    mapContainer.style.cssText = layer;
    this.hud = document.createElement('canvas');
    this.hud.style.cssText = `${layer}pointer-events:none;`;
    this.element.append(this.backdrop, mapContainer, this.hud);
    host.append(this.element);
    this.applySize();

    const pose = cameraAt(this.itinerary, this.state, project.settings);
    this.appliedStyle = styleKey(project.settings, true);
    this.map = new maplibregl.Map({
      container: mapContainer,
      style: buildMapStyle(project.settings, true),
      interactive: false,
      attributionControl: false,
      // The export reads pixels back from the WebGL canvas after the frame has been presented.
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      pixelRatio: this.previewRatio,
      fadeDuration: 0,
      center: pose.center,
      zoom: pose.zoom,
      pitch: pose.pitch,
      bearing: pose.bearing,
      maxPitch: 75,
      renderWorldCopies: true,
      // Keeps the camera height independent of the terrain under it, so follow shots do not bob.
      centerClampedToGround: false,
      refreshExpiredTiles: false,
    });
    this.map.on('render', this.paintHud);
    // A height change made while the style was still loading is applied once it is ready.
    this.map.on('style.load', () => this.syncTerrain());
    this.map.on('error', (event) => {
      this.tileErrors += 1;
      const data = event as unknown as TileErrorData;
      const key = data.tile?.tileID?.key;
      if (data.sourceId && key !== undefined && data.error?.status !== 404) {
        const perSource = this.failedTiles.get(data.sourceId) ?? new Set<string>();
        perSource.add(String(key));
        this.failedTiles.set(data.sourceId, perSource);
      }
      console.debug('[Jetlagged Goose] map error', event.error?.message ?? event);
    });
    this.backdrop.style.visibility = project.settings.globe ? 'visible' : 'hidden';
    this.unsubscribeAssets = this.assets.onChange(() => this.repaint());
    this.assets.setAvatar(project.settings.avatar);
    void this.loadFonts();
    this.applyTime();
  }

  private async loadFonts(): Promise<void> {
    if (!('fonts' in document)) return;
    try {
      await Promise.all([500, 600, 700, 800].map((w) => document.fonts.load(`${w} 32px "Inter Variable"`)));
    } catch {
      // The HUD falls back to the system font stack.
    }
    clearTextCache();
    this.repaint();
  }

  get duration(): number {
    return this.timeline.duration;
  }

  get currentTime(): number {
    return this.time;
  }

  get isExporting(): boolean {
    return this.exporting;
  }

  getProject(): Project {
    return this.project;
  }

  getItinerary(): CompiledItinerary {
    return this.itinerary;
  }

  /** Logical (CSS) size of the stage before display scaling. */
  get logicalSize(): { width: number; height: number } {
    return { width: this.layout.width / MAP_SCALE, height: this.layout.height / MAP_SCALE };
  }

  private applySize(): void {
    const { width, height } = this.logicalSize;
    this.element.style.width = `${width}px`;
    this.element.style.height = `${height}px`;
    this.resizeOverlays();
  }

  private resizeOverlays(): void {
    const { width, height } = this.logicalSize;
    const w = Math.max(1, Math.round(width * this.previewRatio));
    const h = Math.max(1, Math.round(height * this.previewRatio));
    for (const canvas of [this.hud, this.backdrop]) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    const ctx = this.backdrop.getContext('2d');
    if (ctx) drawBackdrop(ctx, w, h);
  }

  /** Applies a new project. During an export the change waits until the export ends. */
  setProject(project: Project): void {
    if (this.destroyed) return;
    if (this.exporting) {
      this.pendingProject = project;
      return;
    }
    const aspectChanged = project.settings.aspect !== this.project.settings.aspect;
    this.project = project;
    this.itinerary = compileItinerary(project);
    this.timeline = buildTimeline(this.itinerary, project.settings);
    this.layout = hudLayout(project.settings);
    this.assets.setAvatar(project.settings.avatar);
    if (aspectChanged) {
      this.applySize();
      this.map.resize();
    }
    const key = styleKey(project.settings, true);
    if (key !== this.appliedStyle) {
      this.appliedStyle = key;
      this.replaceStyle();
    } else {
      this.syncTerrain();
    }
    this.backdrop.style.visibility = project.settings.globe ? 'visible' : 'hidden';
    this.time = clamp(this.time, 0, this.timeline.duration);
    this.applyTime();
  }

  private replaceStyle(): void {
    // MapLibre keeps the old terrain object while a replacement style loads. A frame drawn in
    // that gap pairs it with a style that has no projection yet and throws, so drop it first.
    if (this.map.terrain) {
      try {
        this.map.setTerrain(null);
      } catch {
        // The outgoing style never finished loading, so it never installed terrain of its own.
      }
    }
    // The new style has its own sources: a tile the old one failed to load is no longer needed.
    this.failedTiles = new Map();
    this.unrecoverableTiles = 0;
    this.map.setStyle(buildMapStyle(this.project.settings, true), { diff: false });
  }

  /** Applies a changed terrain height in place, without reloading the whole style. */
  private syncTerrain(): void {
    const { terrain3d, terrainExaggeration } = this.project.settings;
    if (!terrain3d || !this.map.isStyleLoaded() || !this.map.getSource(TERRAIN_SOURCE)) return;
    if (this.map.terrain?.exaggeration === terrainExaggeration) return;
    this.map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: terrainExaggeration });
  }

  /** `scale` is how large one logical pixel appears on screen. */
  setDisplayScale(scale: number): void {
    const ratio = clamp(scale * (window.devicePixelRatio || 1), 0.5, 2);
    if (Math.abs(ratio - this.previewRatio) < 0.02) return;
    this.previewRatio = ratio;
    if (this.exporting || this.destroyed) return;
    this.map.setPixelRatio(ratio);
    this.resizeOverlays();
    this.repaint();
  }

  seek(time: number): void {
    if (this.exporting || this.destroyed) return;
    this.time = clamp(time, 0, this.timeline.duration);
    this.applyTime();
  }

  repaint(): void {
    if (!this.destroyed) this.map.triggerRepaint();
  }

  private applyTime(): void {
    this.moveTo(this.time);
    this.map.triggerRepaint();
  }

  /**
   * Screen projection for the current camera, in design pixels. Returns null for points that
   * are behind the camera or over the globe's horizon: MapLibre would otherwise hand back
   * mirrored coordinates for them and routes would streak across the frame.
   */
  private projector(): (lng: number, lat: number) => ScreenPoint | null {
    const map = this.map;
    const transform = map.transform;
    const center = map.getCenter();
    const worldSize = 512 * Math.pow(2, map.getZoom());
    const pitch = map.getPitch() * RAD;
    const bearing = map.getBearing() * RAD;
    const distance = transform.cameraToCenterDistance || this.logicalSize.height * 1.5;
    const sinP = Math.sin(pitch);
    const cosP = Math.cos(pitch);
    const project = (lng: number, lat: number): ScreenPoint => {
      const p = map.project([lng, lat]);
      return { x: p.x * MAP_SCALE, y: p.y * MAP_SCALE };
    };

    if (!this.project.settings.globe) {
      const cx = mercatorX(center.lng) * worldSize;
      const cy = mercatorY(center.lat) * worldSize;
      const fx = Math.sin(bearing);
      const fy = -Math.cos(bearing);
      return (lng, lat) => {
        const along = (mercatorX(lng) * worldSize - cx) * fx + (mercatorY(lat) * worldSize - cy) * fy;
        if (along * sinP + distance < NEAR_PLANE * distance) return null;
        return project(lng, lat);
      };
    }

    const lambda = center.lng * RAD;
    const phi = center.lat * RAD;
    const radius = worldSize / (2 * Math.PI) / Math.max(0.05, Math.cos(phi));
    const up = [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
    const east = [-Math.sin(lambda), Math.cos(lambda), 0];
    const north = [-Math.sin(phi) * Math.cos(lambda), -Math.sin(phi) * Math.sin(lambda), Math.cos(phi)];
    const forward = [0, 1, 2].map((i) => north[i] * Math.cos(bearing) + east[i] * Math.sin(bearing));
    const camera = [0, 1, 2].map((i) => radius * up[i] + distance * (cosP * up[i] - sinP * forward[i]));
    const view = [0, 1, 2].map((i) => sinP * forward[i] - cosP * up[i]);
    const probe = new MapLngLat(0, 0);
    return (lng, lat) => {
      const l = lng * RAD;
      const f = lat * RAD;
      const cosF = Math.cos(f);
      const depth =
        (radius * cosF * Math.cos(l) - camera[0]) * view[0] +
        (radius * cosF * Math.sin(l) - camera[1]) * view[1] +
        (radius * Math.sin(f) - camera[2]) * view[2];
      if (depth < NEAR_PLANE * distance) return null;
      probe.lng = lng;
      probe.lat = lat;
      if (transform.isLocationOccluded(probe)) return null;
      return project(lng, lat);
    };
  }

  private frame(ctx: CanvasRenderingContext2D, scale: number, clear: boolean, glassSources: CanvasImageSource[]) {
    const settings = this.project.settings;
    const info = MAP_STYLE_INFO[settings.mapStyle];
    drawHud({
      ctx,
      scale,
      clear,
      settings,
      itinerary: this.itinerary,
      state: this.state,
      layout: this.layout,
      theme: info.theme,
      credit: info.credit,
      projectPoint: this.projector(),
      centerLng: this.map.getCenter().lng,
      globe: settings.globe,
      assets: this.assets,
      countryName: this.countryName,
      glassSources,
    });
  }

  private paintHud = (): void => {
    if (this.destroyed) return;
    const ctx = this.hud.getContext('2d');
    if (!ctx) return;
    const mapCanvas = this.map.getCanvas();
    const sources: CanvasImageSource[] = this.project.settings.globe ? [this.backdrop, mapCanvas, this.hud] : [mapCanvas, this.hud];
    this.frame(ctx, this.hud.width / this.layout.width, true, sources);
  };

  /** True once the style and every tile the current view needs have loaded (or failed). */
  isSettled(): boolean {
    return this.map.loaded() && this.map.areTilesLoaded();
  }

  /** Resolves when the current view has finished loading, or after `timeoutMs`. */
  async whenSettled(timeoutMs = 15000): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    while (!this.destroyed && performance.now() < deadline) {
      if (this.isSettled()) return true;
      this.map.triggerRepaint();
      await sleep(50);
    }
    return this.isSettled();
  }

  /** Number of tile downloads that failed and have not been recovered. */
  failedTileCount(): number {
    let count = this.unrecoverableTiles;
    for (const tiles of this.failedTiles.values()) count += tiles.size;
    return count;
  }

  /**
   * Makes MapLibre download the failed tiles again. A failed tile is never re-requested while
   * it stays in view, and `map.refreshTiles` marks it as drawable while it still has no data,
   * which crashes the next draw of an elevation tile. Evicting the tile is the safe route: the
   * next source update adds it back in its loading state. That uses an internal MapLibre
   * method, so when it is missing the failure is kept on the books instead of forgotten.
   */
  private retryFailedTiles(): void {
    const pending = this.failedTiles;
    this.failedTiles = new Map();
    const managers = (this.map.style as unknown as { tileManagers?: Record<string, { _removeTile?: (key: string) => void } | undefined> })
      .tileManagers;
    for (const [sourceId, keys] of pending) {
      // A source the style no longer has cannot leave a hole in the frame.
      if (managers && !(sourceId in managers)) continue;
      const manager = managers?.[sourceId];
      if (typeof manager?._removeTile !== 'function') {
        this.unrecoverableTiles += keys.size;
        continue;
      }
      for (const key of keys) manager._removeTile(key);
    }
    // A camera update, even to the same pose, is what makes MapLibre look for missing tiles.
    this.moveTo(this.time);
  }

  beginExport(): void {
    this.exporting = true;
    this.timeBeforeExport = this.time;
    // Tiles that failed while previewing stay on the list, so the first frame downloads them again.
    this.unrecoverableTiles = 0;
    this.setRasterFade(0);
    this.map.setPixelRatio(MAP_SCALE);
  }

  /** Restores the preview exactly as it was before the export, even if the export failed half way. */
  endExport(): void {
    if (!this.exporting) return;
    this.exporting = false;
    if (this.destroyed) return;
    this.time = this.timeBeforeExport;
    try {
      this.setRasterFade(RASTER_FADE_MS);
      this.map.setPixelRatio(this.previewRatio);
      this.resizeOverlays();
    } catch (error) {
      console.debug('[Jetlagged Goose] could not fully restore the preview', error);
    }
    const pending = this.pendingProject;
    this.pendingProject = null;
    if (pending) this.setProject(pending);
    else this.applyTime();
  }

  private setRasterFade(ms: number): void {
    // setPaintProperty throws while a style is still loading; fading is cosmetic, so skip it then.
    if (!this.map.isStyleLoaded()) return;
    for (const layer of this.map.getStyle()?.layers ?? []) {
      if (layer.type === 'raster') this.map.setPaintProperty(layer.id, 'raster-fade-duration', ms);
    }
  }

  private moveTo(time: number): void {
    this.time = clamp(time, 0, this.timeline.duration);
    this.state = sampleTimeline(this.timeline, this.itinerary, this.time);
    const pose = cameraAt(this.itinerary, this.state, this.project.settings);
    this.map.jumpTo({ center: pose.center, zoom: pose.zoom, pitch: pose.pitch, bearing: pose.bearing, padding: pose.padding });
  }

  /**
   * Moves to `time` and renders synchronously, waiting for every tile the frame needs.
   * `map.redraw()` is used instead of animation frames so a throttled tab cannot stall the export.
   * MapLibre reports a view as loaded even when some of its tiles failed to download, so failed
   * tiles are tracked separately and retried before the frame is accepted.
   */
  async renderForExport(time: number, options: { timeoutMs?: number; cancelled?: () => boolean } = {}): Promise<FrameRender> {
    this.moveTo(time);
    const deadline = performance.now() + (options.timeoutMs ?? 12000);
    let retries = 0;
    for (;;) {
      this.map.redraw();
      if (this.destroyed || options.cancelled?.()) return { settled: false, failedTiles: this.failedTileCount(), cancelled: true };
      if (this.isSettled()) {
        if (this.failedTileCount() > 0 && retries < MAX_TILE_RETRIES && performance.now() < deadline) {
          retries += 1;
          await sleep(300 * retries);
          this.retryFailedTiles();
          continue;
        }
        // One more pass lets label placement catch up with tiles that arrived during the last draw.
        this.map.redraw();
        return { settled: true, failedTiles: this.failedTileCount(), cancelled: false };
      }
      if (performance.now() > deadline) return { settled: false, failedTiles: this.failedTileCount(), cancelled: false };
      await sleep(16);
    }
  }

  /** Renders the current frame without waiting for tiles. Used by the real-time recording fallback. */
  renderNow(time: number): void {
    this.moveTo(time);
    this.map.redraw();
  }

  /** Paints backdrop, map and HUD for the current frame onto an export canvas. */
  compose(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (this.project.settings.globe) drawBackdrop(ctx, width, height);
    else {
      ctx.fillStyle = '#05070a';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(this.map.getCanvas(), 0, 0, width, height);
    ctx.restore();
    this.frame(ctx, width / this.layout.width, false, [ctx.canvas]);
  }

  /** Country codes the HUD may draw, so their flags can be loaded before an export starts. */
  flagCodes(): string[] {
    const codes = new Set<string>();
    for (const trip of this.itinerary.trips) for (const stop of trip.trip.stops) if (stop.countryCode) codes.add(stop.countryCode);
    return [...codes];
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribeAssets();
    this.map.remove();
    this.element.remove();
  }
}
