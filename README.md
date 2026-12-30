# Jetlagged Goose

Turn your trips into an animated map video. Free, open source, no watermark, no account, no API key.

**Try it: [goose.aidojo.si](https://goose.aidojo.si)**

Why a goose? Geese cross continents every year and never post about it. You went places too, so post about it.

**Status: beta.** Tested in desktop Chrome. Phones, Safari and Firefox are not tested yet, so expect rough edges there and please open an issue.

Jetlagged Goose runs entirely in your browser. You add trips, pick a look, press Export and get a 1080p MP4 ready for Reels, Shorts or YouTube. Nothing is uploaded.

![Globe Hub Recap preset on desktop](screenshots/desktop-preset1-globe.png)

| Trip-by-trip on mobile | End card |
| --- | --- |
| ![Dark Terrain preset on a phone](screenshots/mobile-preset2-terrain.png) | ![End card with total distance, trips, places and states](screenshots/end-card.png) |

## What you get

- **Unlimited trips and stops.** No paywall, no watermark, MIT licence.
- **Three map styles, zero API keys**
  - 3D Satellite Globe: Esri World Imagery on a MapLibre globe with atmosphere.
  - Dark Terrain: shaded mountain relief with snow caps, built from open elevation data.
  - Classic Atlas: a clean, light vector map with soft relief.
- **Two one-click 2026 recap presets**
  - Globe Hub Recap: glowing arcs fan out from home on a satellite globe, vehicles follow their heading, a frosted glass card totals the year.
  - Trip-by-Trip Terrain: one trip at a time along real roads, a live "km travelled in 2026" counter, a "Trip n of N" card and a round traveller avatar.
- **A full editor on phone and desktop**
  - Add, rename, reorder and delete trips and stops. Undo and redo.
  - Instant search over 1,794 bundled places (690 in India). For anywhere else, one tap searches OpenStreetMap.
  - Quick paste: type an itinerary and get a map (see below).
  - Eight transport modes: plane, train, car, motorcycle, bus, ship, walk and a custom avatar. Set one per trip or per leg.
  - "Follow roads" snaps a trip's ground legs to real roads. A flight in the same trip stays an arc, so one trip can fly in and then drive.
  - Aspect ratios 9:16, 16:9 and 1:1. The preview frame always matches the export.
  - Line width, glow, arc curve and four palettes: Neon Prism, Sunset Gold, Ocean Cyan, Minimal White.
  - Camera: follow the active route or hold a full-map overview, with tilt, orbit and zoom.
  - Toggles for city labels, flags, the live counter, the trip card, the country reveal and the end card.
  - Custom end-card title, year, subtitle or handle, stats and kilometres or miles.
- **Import and export**: GPX in and out, JSON in and out, and a share link that holds the whole map in the URL.
- **Watermark-free video export**: 1080x1920, 1920x1080 or 1080x1080 at 30 or 60 fps.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Other commands:

```bash
npm test           # Vitest unit tests for the engine
npm run typecheck  # tsc --noEmit
npm run build      # type-check and build into dist/
npm run preview    # serve dist/ on http://localhost:4173
```

`dist/` is a static site with relative paths. Host it anywhere, a GitHub Pages project site included.

Browser checks run against a served build with Chrome. They find Chrome on macOS and Linux (set `CHROME_PATH` for another binary). On macOS they render on the GPU; elsewhere they use software rendering. Set `GL=hardware` or `GL=software` to choose:

```bash
npm run build && npm run preview &
npm run screenshots                     # the three images in screenshots/, with page checks
node scripts/e2e-check.mjs              # editor flows: presets, paste, search, import, share, undo
node scripts/export-check.mjs "http://localhost:4173/?preset=terrain" /tmp/goose-test
node scripts/export-failure-check.mjs   # exports against a dead and a flaky tile server
```

## Quick paste

Paste trips on one line, separated by commas:

```text
Delhi -> Varanasi (train), Delhi -> Mumbai (flight), Delhi -> Kasol (car)
```

Or one trip per line, with optional titles and per-leg transport:

```text
Golden Triangle: Delhi -> Agra (train) -> Jaipur (bus) -> Delhi
Spiti: Shimla -> Kaza -> Manali (bike)
Ladakh: Delhi -> Leh (flight) -> Nubra Valley (bike)
Delhi to Kathmandu by flight
```

Or name your home once and list destinations:

```text
Home: Delhi
Varanasi (train)
Goa (flight)
```

Arrows can be `->`, `=>`, `→`, `>`, `to`, `then` or a dash with spaces. Transport words such as flight, train, car, bike, bus, ferry and trek are understood, and so are emoji. Places the bundled list does not know are looked up on OpenStreetMap. If you give no transport, Jetlagged Goose guesses from the distance.

## How export works

Export does not record your screen. It steps through the animation one frame at a time:

1. Move the camera to the frame's time and redraw the map synchronously.
2. Wait until every tile that frame needs has loaded.
3. Paint the map canvas, then the routes, labels and cards, onto a canvas at the export resolution.
4. Hand that canvas to WebCodecs `VideoEncoder` and mux the result into an MP4 with `mp4-muxer`.

So a slow device still produces a smooth video. It just takes longer. The codec is H.264 where the browser offers it, then VP9, then AV1.

Browsers without a usable `VideoEncoder` fall back to `MediaRecorder`. That path records in real time after warming the tile cache, and usually produces WebM. Keep the tab visible while it records.

A progress window shows the frame count and percentage, and has a cancel button. The file downloads as soon as it is ready.

If a map tile fails to download, Jetlagged Goose retries it. Frames that still had tiles missing are counted and reported with the finished file, and an export stops with an error when tiles keep failing, so a broken connection cannot quietly produce a video with holes in it.

The file is assembled in memory. The Export tab shows the expected size up front and refuses a size the device cannot hold safely: about 120 MB on a device that reports 4 GB of memory or less (or, where the browser does not say, on a touch device), and about 500 MB elsewhere. Building the file needs roughly three times its size in memory.

## Browser support

| Browser | Preview | Export |
| --- | --- | --- |
| Chrome, Edge, Brave, Opera (desktop and Android) | Yes | MP4 through WebCodecs |
| Safari 16.4 and later | Yes | MP4 through WebCodecs |
| Firefox 130 and later | Yes | MP4 or WebM, depending on the encoders it ships |
| Older browsers with WebGL | Yes | WebM through MediaRecorder |

The frosted glass end card needs canvas filters. Where they are missing it falls back to a tinted card.

## Architecture

```text
src/
  engine/      Pure TypeScript. No DOM, no React, no MapLibre.
  render/      MapLibre styles, the 2D HUD painter, vehicle sprites, the stage and the exporter.
  components/  React editor: trips, style and export panels, preview, transport bar.
  lib/         App state (zustand), the playback clock, geocoding, files, boot.
  presets/     The two recap presets and their baked road tracks.
  data/        The bundled places dataset.
tests/         Vitest suites for the engine.
scripts/       Dataset builders and the screenshot and export checks.
```

### The engine

`src/engine` holds everything that is not pixels, so another client (a native iOS app, a CLI renderer) can share the same schema and maths. Its only dependency is `lz-string`, and a test fails if it ever imports the DOM or the app.

| Module | What it does |
| --- | --- |
| `types.ts`, `project.ts` | The project schema, defaults, and `normalizeProject` for untrusted input. |
| `geo.ts` | Haversine distance, bearing, destination point, great-circle interpolation and arcs, Mercator, path simplification. |
| `itinerary.ts` | Compiles trips into drawable paths with cumulative distance, legs, stats and colours. |
| `timeline.ts` | Lays trips on a time axis and samples it: phase, active trip and leg, running km, traveller position. |
| `camera.ts`, `layout.ts` | Camera pose per frame and the HUD layout per aspect ratio. |
| `parser.ts` | The quick-paste itinerary parser. |
| `gpx.ts` | GPX reader (tracks, routes, waypoints, simplification) and writer. |
| `codec.ts` | Share-link codec and encoded polylines. |
| `search.ts` | Place index, search and exact lookup. |

Every frame is a pure function of `(project, time)`. That is what makes scrubbing exact and lets the exporter step frames in any order.

### Rendering

MapLibre draws the basemap. Everything else (routes, glow, stop dots, vehicles, labels, counter, cards) is painted on a 2D canvas by `render/hud.ts`, using MapLibre only to project coordinates. The same function paints the preview and the export, so what you see is what you get.

The map is laid out at half the export size and rendered at a pixel ratio of 2 for export. The preview scales that same layout to fit your screen, so framing never changes between preview and video.

## Map data and credits

Jetlagged Goose uses only sources that work without an API key:

| Layer | Source | Terms |
| --- | --- | --- |
| Satellite imagery | Esri World Imagery | © Esri, Maxar, Earthstar Geographics. See Esri's terms of use. |
| Vector map (Dark Terrain, Classic Atlas, place names) | [OpenFreeMap](https://openfreemap.org) | OpenMapTiles schema. Data © OpenStreetMap contributors, ODbL. |
| Elevation and hillshade | Mapzen Terrarium tiles on AWS Open Data | See the [Terrain Tiles attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). |
| Place search fallback | Nominatim | © OpenStreetMap contributors. Asked only on request, never while typing, and at most once a second. |
| "Follow roads" | OSRM public demo server | © OpenStreetMap contributors. For light use only. |
| Bundled places | [GeoNames](https://www.geonames.org) | CC BY 4.0, plus hand-entered treks, passes and regions. |

CARTO's raster basemaps (Dark Matter, Voyager, Positron) are not used. As of December 2026 they return an "API key required" watermark on every request without a key, which rules them out for a key-free tool. The Dark Terrain and Classic Atlas styles are built on OpenFreeMap and open elevation data instead.

**Credit the map providers when you publish a video.** The video itself carries no Jetlagged Goose branding. Map data still has licences, so a small map credit line is printed in the video by default. If you switch it off under Style, add the credit in your caption.

Country and state borders leave out disputed and maritime segments.

Also used: [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause), [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT), [flag-icons](https://github.com/lipis/flag-icons) (MIT), [Inter](https://rsms.me/inter/) (OFL), [Lucide](https://lucide.dev) (ISC), React, Vite, Tailwind CSS, zustand and lz-string.

### How the site is published

The site at [goose.aidojo.si](https://goose.aidojo.si) is served by GitHub Pages from the `gh-pages` branch. That branch holds only the output of `npm run build`, an empty `.nojekyll` file and a `CNAME` file with the address. It is replaced on each release, so do not base work on it.

### Rebuilding the bundled data

```bash
npm run build:cities                 # downloads GeoNames dumps into .cache/ and rewrites src/data/cities.json
node scripts/build-preset-tracks.mjs # refetches road geometry for the terrain preset from OSRM
```

## Privacy

There is no server and no analytics. Your maps are saved in your browser's local storage. Share links contain the map itself, compressed into the URL. An uploaded avatar never leaves your device and is left out of share links. It is part of a project file you save with Save JSON, so it travels with that file if you send it to someone.

The only network requests are map tiles, fonts for map labels, and the place search and road routing you trigger yourself.

## Limits worth knowing

- A map holds up to 300 trips of up to 200 stops each. The editor refuses to go past that. An imported project file that brings more is cut to the limit with a notice, and a GPX route that names more stops than a trip holds is left out with a notice. The app never makes a link past the limits; one made by hand is cut to them when opened. A map you already saved is never trimmed. A share link holds about seventy trips with full road tracks; a bigger map is shared as a JSON file. Imported files can be up to 25 MB and an avatar photo up to 30 MB.
- Maps are saved in this browser only, each as its own entry under My maps on the Export tab. A share link, a preset or a JSON project file opens as a new map and never replaces a saved one. A GPX file adds its routes to the map that is open. Build map and Clear all also change the map that is open; Undo brings it back until you reload. Clearing the browser's site data removes every map, so use Save JSON for a copy you can keep.
- Export speed depends on your GPU and connection, because each frame waits for its tiles.
- The public OSRM and Nominatim servers are shared and rate limited. For heavy use, point `src/lib/geocode.ts` at your own.
- `mp4-muxer` is maintained but its author now recommends Mediabunny as the successor. Swapping it is a change to one file, `src/render/export.ts`.

## Licence

[MIT](LICENSE)
