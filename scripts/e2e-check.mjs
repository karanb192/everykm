// Browser smoke test for the editor flows against a served build.
// Usage: npx vite preview --port 4173 &   then   node scripts/e2e-check.mjs [base url]
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gl, launchChrome, rendererMatches, webglRenderer } from './browser.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/';
const dir = mkdtempSync(join(tmpdir(), 'ek-e2e-'));
const browser = await launchChrome();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
let lastCheck = 'start';
page.on('pageerror', (e) => errors.push(`uncaught: ${e.message} (after "${lastCheck}") ${(e.stack ?? '').split('\n').slice(1, 4).join(' <- ').slice(0, 300)}`));

const results = [];
const check = (name, ok, detail = '') => {
  lastCheck = name;
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`);
};
const project = () => page.evaluate(() => window.everykm.store.getState().project);
const ready = async (p = page) => {
  await p.waitForFunction(() => !!window.everykm?.runtime.stage, null, { timeout: 30000 });
};

await page.goto(base, { waitUntil: 'load' });
await ready();
const renderer = await webglRenderer(page);
check(`the map renders with ${gl} WebGL, as asked`, rendererMatches(renderer), renderer);
let p = await project();
check('first load opens Preset 1 on the satellite globe', p.settings.mapStyle === 'satellite-globe' && p.trips.length === 10);
await page.waitForTimeout(1500);
const snap = await page.evaluate(() => window.everykm.player.getSnapshot());
check('first load is playing', snap.playing && snap.time > 0, `time ${snap.time.toFixed(2)}s`);

await page.click('[data-preset="terrain"]');
p = await project();
check('Preset 2 loads dark terrain trip-by-trip', p.settings.mapStyle === 'dark-terrain' && p.trips.length === 8 && p.settings.marker === 'avatar');

await page.fill('textarea[aria-label="Paste an itinerary"]', 'Delhi -> Varanasi (train), Delhi -> Mumbai (flight), Delhi -> Kasol (car)');
await page.getByRole('button', { name: 'Build map' }).click();
await page.waitForFunction(() => window.everykm.store.getState().project.trips.length === 3, null, { timeout: 15000 });
p = await project();
check('quick paste builds three trips with modes', p.trips.map((t) => t.mode).join() === 'train,plane,car' && p.trips.every((t) => t.stops.length === 2));

await page.fill('textarea[aria-label="Paste an itinerary"]', 'Trek: Delhi -> Barot Himachal Pradesh (bus)');
await page.getByRole('button', { name: 'Add to trips' }).click();
await page.waitForFunction(() => window.everykm.store.getState().project.trips.length === 4, null, { timeout: 30000 }).catch(() => {});
p = await project();
const barot = p.trips[3]?.stops[1];
check('unknown town is geocoded through OpenStreetMap', !!barot && Math.abs(barot.lat - 32.03) < 0.3 && barot.countryCode === 'IN', barot ? `${barot.name} ${barot.lat.toFixed(2)},${barot.lng.toFixed(2)}` : 'not found');

await page.getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
check('undo removes the last added trip', (await project()).trips.length === 3);
await page.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' }).click();
check('redo restores it', (await project()).trips.length === 4);

await page.getByRole('button', { name: 'Add trip' }).click();
p = await project();
const added = p.trips[p.trips.length - 1];
check('new trip starts from home', added.stops.length === 1 && added.stops[0].name === 'Delhi');
await page.fill('input[placeholder="Add next stop…"]', 'jaip');
await page.waitForSelector('[role="option"]');
await page.keyboard.press('Enter');
p = await project();
check('city search adds a stop', p.trips[p.trips.length - 1].stops[1]?.name === 'Jaipur');
// Typing must never call OpenStreetMap by itself: its public search forbids autocomplete.
let nominatimCalls = 0;
page.on('request', (r) => { if (r.url().includes('nominatim.openstreetmap.org')) nominatimCalls += 1; });
await page.fill('input[placeholder="Add next stop…"]', 'Barot');
await page.waitForTimeout(1800);
check('typing alone sends nothing to OpenStreetMap', nominatimCalls === 0, `${nominatimCalls} requests`);
await page.click('[data-action="search-online"]');
await page.waitForSelector('[role="option"]:has-text("OSM")', { timeout: 20000 }).catch(() => {});
const osmRows = await page.locator('[role="option"]:has-text("OSM")').count();
check('an explicit search asks OpenStreetMap once', nominatimCalls === 1 && osmRows > 0, `${nominatimCalls} request, ${osmRows} results`);
await page.fill('input[placeholder="Add next stop…"]', '');

const before = await page.evaluate(() => ({ playing: window.everykm.player.getSnapshot().playing, trips: window.everykm.store.getState().project.trips.length }));
await page.getByRole('button', { name: 'Add trip' }).focus();
await page.keyboard.press('Space');
const after = await page.evaluate(() => ({ playing: window.everykm.player.getSnapshot().playing, trips: window.everykm.store.getState().project.trips.length }));
check('Space on a focused button presses the button, not play', after.playing === before.playing && after.trips === before.trips + 1);
await page.getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();

await page.getByRole('button', { name: 'Move trip up' }).last().click();
p = await project();
check('reorder moves the trip up', p.trips[p.trips.length - 2].stops[1]?.name === 'Jaipur');
await page.getByRole('button', { name: 'Delete trip' }).last().click();
check('delete removes a trip', (await project()).trips.length === 4);

await page.click('[data-tab="style"]');
await page.getByRole('radio', { name: /1:1/ }).click();
await page.waitForTimeout(500);
let size = await page.evaluate(() => {
  const r = document.querySelector('[data-stage]').getBoundingClientRect();
  const c = window.everykm.runtime.stage.map.getCanvas();
  return { ratio: r.width / r.height, canvasRatio: c.width / c.height };
});
check('1:1 makes the preview frame square', Math.abs(size.ratio - 1) < 0.01 && Math.abs(size.canvasRatio - 1) < 0.01, JSON.stringify(size));
await page.getByRole('radio', { name: /16:9/ }).click();
await page.waitForTimeout(500);
size = await page.evaluate(() => {
  const r = document.querySelector('[data-stage]').getBoundingClientRect();
  return { ratio: r.width / r.height };
});
check('16:9 makes the preview frame wide', Math.abs(size.ratio - 16 / 9) < 0.02, JSON.stringify(size));
await page.getByRole('switch', { name: /3D terrain/ }).check({ force: true });
await page.getByRole('switch', { name: /Globe projection/ }).check({ force: true });
const settled = await page.evaluate(() => window.everykm.runtime.stage.whenSettled(60000));
p = await project();
check('3D terrain and globe render on the dark style', settled && p.settings.terrain3d && p.settings.globe);
// Style swaps while 3D terrain is live used to crash MapLibre between the old and new style.
const errorsBefore = errors.length;
await page.evaluate(async () => {
  const { store, player } = window.everykm;
  const set = (patch) => store.getState().updateSettings(patch);
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  player.play();
  for (let round = 0; round < 3; round++) {
    for (const patch of [
      { showMapLabels: true },
      { terrainExaggeration: 2.4 },
      { mapStyle: 'light-atlas', globe: false },
      { mapStyle: 'satellite-globe', globe: true },
      { terrainExaggeration: 1.2 },
      { mapStyle: 'dark-terrain', globe: round % 2 === 0, showMapLabels: false },
    ]) {
      set(patch);
      await pause(round === 0 ? 5 : 90);
    }
  }
  player.pause();
});
const afterSwaps = await page.evaluate(() => window.everykm.runtime.stage.whenSettled(60000));
const height = await page.evaluate(() => window.everykm.runtime.stage.map.terrain?.exaggeration);
check('rapid style changes with 3D terrain on do not crash the map', afterSwaps && errors.length === errorsBefore, errors.slice(errorsBefore).join(' | '));
check('terrain height changes apply in place', height === 1.2, `exaggeration ${height}`);
await page.getByRole('radio', { name: /9:16/ }).click();

await page.click('[data-tab="export"]');
const gpx = `<?xml version="1.0"?><gpx version="1.1"><wpt lat="32.01" lon="77.315"><name>Kasol</name></wpt><trk><name>Kheerganga trek</name><trkseg>${Array.from({ length: 300 }, (_, i) => `<trkpt lat="${(32.01 - i * 0.00006 + Math.sin(i / 9) * 0.0005).toFixed(6)}" lon="${(77.315 + i * 0.00065).toFixed(6)}"/>`).join('')}</trkseg></trk></gpx>`;
writeFileSync(join(dir, 'trek.gpx'), gpx);
await page.setInputFiles('input[data-action="import-file"]', join(dir, 'trek.gpx'));
await page.waitForFunction(() => window.everykm.store.getState().project.trips.length === 5, null, { timeout: 10000 }).catch(() => {});
p = await project();
const trek = p.trips[4];
check('GPX import adds a track trip', !!trek && trek.trackSource === 'gpx' && trek.track.length > 5 && trek.track.length < 300 && trek.stops[0].name === 'Kasol', trek ? `${trek.track.length} points, mode ${trek.mode}` : '');

const [jsonDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save JSON' }).click()]);
const jsonPath = join(dir, 'project.json');
await jsonDownload.saveAs(jsonPath);
const saved = JSON.parse(readFileSync(jsonPath, 'utf8'));
check('JSON export holds the project', saved.trips.length === 5 && saved.settings.mapStyle === 'dark-terrain');
const [gpxDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save GPX' }).click()]);
const gpxPath = join(dir, 'project.gpx');
await gpxDownload.saveAs(gpxPath);
const gpxOut = readFileSync(gpxPath, 'utf8');
check('GPX export has a track per trip', (gpxOut.match(/<trk>/g) ?? []).length === 5 && gpxOut.includes('<wpt'));

await page.getByRole('button', { name: 'Copy share link' }).first().click();
const link = await page.evaluate(() => navigator.clipboard.readText());
check('share link is copied', link.includes('#p=r1.'), `${link.length} chars`);
const second = await context.newPage();
second.on('pageerror', (e) => errors.push(`uncaught (shared page): ${e.message}`));
await second.goto(link, { waitUntil: 'load' });
await ready(second);
const shared = await second.evaluate(() => window.everykm.store.getState().project);
check(
  'share link reopens the same map',
  shared.trips.length === 5 && shared.settings.terrain3d === true && shared.trips[4].track.length === trek.track.length && shared.trips[0].stops[1].name === 'Varanasi',
);
await second.close();

await page.reload({ waitUntil: 'load' });
await ready();
check('work is restored from local storage after a reload', (await project()).trips.length === 5);

// A share link opened over saved work must not cost the user that work once an edit autosaves.
const other = 'Other: Paris -> Rome (train)';
const visitor = await context.newPage();
await visitor.goto(base, { waitUntil: 'load' });
await ready(visitor);
await visitor.fill('textarea[aria-label="Paste an itinerary"]', other);
await visitor.getByRole('button', { name: 'Build map' }).click();
await visitor.waitForFunction(() => window.everykm.store.getState().project.trips.length === 1, null, { timeout: 15000 });
const otherLink = await visitor.evaluate(() => window.everykm.store.getState().project).then(() => visitor.getByRole('button', { name: 'Copy share link' }).first().click()).then(() => visitor.evaluate(() => navigator.clipboard.readText()));
check('pasting over a five-trip map keeps that map as an earlier map', (await visitor.evaluate(() => window.everykm.store.getState().earlier.map((e) => e.project.trips.length))).includes(5));
await visitor.evaluate(() => window.everykm.store.getState().openEarlier(window.everykm.store.getState().earlier[0].savedAt));
await visitor.waitForTimeout(600);
await visitor.goto('about:blank');
await visitor.goto(otherLink, { waitUntil: 'load' });
await ready(visitor);
await visitor.evaluate(() => window.everykm.store.getState().renameProject('Edited shared copy'));
await visitor.waitForTimeout(700);
await visitor.goto('about:blank');
await visitor.goto(base, { waitUntil: 'load' });
await ready(visitor);
const afterLink = await visitor.evaluate(() => ({ open: window.everykm.store.getState().project.name, earlier: window.everykm.store.getState().earlier.map((e) => e.project.trips.length) }));
check('a share link opened over saved work keeps that work as an earlier map', afterLink.open === 'Edited shared copy' && afterLink.earlier.includes(5), JSON.stringify(afterLink));
await visitor.click('[data-tab="export"]');
await visitor.locator('[data-earlier-maps] button').first().click();
const restored = await visitor.evaluate(() => ({ trips: window.everykm.store.getState().project.trips.length, earlier: window.everykm.store.getState().earlier.map((e) => e.project.name) }));
check('opening an earlier map brings it back and keeps the one it replaced', restored.trips === 5 && restored.earlier.includes('Edited shared copy'), JSON.stringify(restored));
await visitor.close();
await page.reload({ waitUntil: 'load' });
await ready();

await page.click('[data-tab="export"]');
await page.setInputFiles('input[data-action="import-file"]', jsonPath);
await page.waitForTimeout(400);
check('JSON import reopens the project', (await project()).trips.length === 5);

writeFileSync(join(dir, 'bad.json'), '{"trips": "nope"}');
await page.setInputFiles('input[data-action="import-file"]', join(dir, 'bad.json'));
await page.waitForTimeout(300);
check('a bad file is rejected without touching the project', (await project()).trips.length === 5);

await page.click('[data-tab="trips"]');
await page.getByRole('button', { name: 'Clear all' }).click();
await page.waitForTimeout(100);
await page.reload({ waitUntil: 'load' });
await ready();
check('an emptied project stays empty after an immediate reload', (await project()).trips.length === 0);

for (const hash of ['#p=%', '#p=%E0%A4%A', '#p=r1.not-a-real-link']) {
  const broken = await context.newPage();
  const crashes = [];
  broken.on('pageerror', (e) => crashes.push(e.message));
  await broken.goto(base + hash, { waitUntil: 'load' });
  const started = await broken.waitForFunction(() => !!window.everykm?.runtime.stage, null, { timeout: 15000 }).then(() => true, () => false);
  check(`a damaged share link (${hash}) still opens the app`, started && crashes.length === 0, crashes.join(' | '));
  await broken.close();
}

const presetPage = await context.newPage();
await presetPage.goto(`${base}?preset=terrain&t=0.5`, { waitUntil: 'load' });
await ready(presetPage);
const presetState = await presetPage.evaluate(() => ({ search: window.location.search, style: window.everykm.store.getState().project.settings.mapStyle }));
check('a preset link is applied once and then leaves the URL', presetState.style === 'dark-terrain' && !presetState.search.includes('preset'), presetState.search);
await presetPage.close();

await page.evaluate(() => window.everykm.runtime.stage.whenSettled(30000));
check('no console errors or uncaught exceptions', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
