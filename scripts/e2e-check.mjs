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

// A place search server that is busy must say so, allow another try, and never cost a pasted trip a stop.
let busy = true;
let busyCalls = 0;
await page.route('**/nominatim.openstreetmap.org/**', (route) => {
  if (!busy) return route.continue();
  busyCalls += 1;
  return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
});
await page.fill('input[placeholder="Add next stop…"]', 'Kibber');
await page.click('[data-action="search-online"]');
await page.waitForFunction(() => /busy right now/.test(document.body.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
const busyText = await page.evaluate(() => /The free place search server is busy right now/.test(document.body.textContent ?? ''));
const canRetry = await page.locator('[data-action="search-online"]').count();
check('a busy place search says so and can be tried again', busyText && canRetry === 1 && busyCalls === 1, `message shown ${busyText}, retry offered ${canRetry}, ${busyCalls} request`);
await page.fill('input[placeholder="Add next stop…"]', '');
const tripsBeforeBusyPaste = (await project()).trips.length;
const busyPaste = 'Hills: Delhi -> Zzyzxtown Nowhere -> Agra';
await page.fill('textarea[aria-label="Paste an itinerary"]', busyPaste);
await page.getByRole('button', { name: 'Add to trips' }).click();
await page.waitForFunction(() => /Nothing was built/.test(window.everykm.store.getState().toast?.message ?? ''), null, { timeout: 15000 }).catch(() => {});
const afterBusyPaste = await page.evaluate(() => ({ trips: window.everykm.store.getState().project.trips.length, toast: window.everykm.store.getState().toast?.message ?? '', text: document.querySelector('textarea[aria-label="Paste an itinerary"]').value }));
check(
  'a paste whose place could not be looked up builds nothing and keeps its text',
  afterBusyPaste.trips === tripsBeforeBusyPaste && /busy right now.*Nothing was built/.test(afterBusyPaste.toast) && afterBusyPaste.text === busyPaste,
  JSON.stringify(afterBusyPaste),
);
await page.fill('textarea[aria-label="Paste an itinerary"]', '');
busy = false;
await page.unroute('**/nominatim.openstreetmap.org/**');
// The browser logs each simulated 503. Those are this check's own doing, not the app's.
for (let i = errors.length - 1; i >= 0; i--) if (/status of 503/.test(errors[i])) errors.splice(i, 1);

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

await page.click('[data-tab="export"]');
await page.setInputFiles('input[data-action="import-file"]', jsonPath);
await page.waitForTimeout(400);
check('JSON import reopens the project', (await project()).trips.length === 5);

writeFileSync(join(dir, 'bad.json'), '{"trips": "nope"}');
await page.setInputFiles('input[data-action="import-file"]', join(dir, 'bad.json'));
await page.waitForTimeout(300);
check('a bad file is rejected without touching the project', (await project()).trips.length === 5);

writeFileSync(join(dir, 'huge.json'), Buffer.alloc(26 * 1024 * 1024, 0x20));
await page.setInputFiles('input[data-action="import-file"]', join(dir, 'huge.json'));
await page.waitForTimeout(300);
const refusal = await page.evaluate(() => window.everykm.store.getState().toast?.message ?? '');
check('a file too large to be a map is refused before it is read', (await project()).trips.length === 5 && /more than/.test(refusal), refusal);

await page.click('[data-tab="trips"]');
await page.getByRole('button', { name: 'Clear all' }).click();
await page.waitForTimeout(100);
await page.reload({ waitUntil: 'load' });
await ready();
check('an emptied project stays empty after an immediate reload', (await project()).trips.length === 0);

// Work saved before the trip limit existed, or made past it, must survive a reload and an edit.
const crowded = await context.newPage();
await crowded.goto(base, { waitUntil: 'load' });
await ready(crowded);
await crowded.evaluate(() => {
  const trip = (i) => ({ id: `t${i}`, mode: 'car', stops: [{ id: `a${i}`, name: 'Delhi', lat: 28.61, lng: 77.21 }, { id: `b${i}`, name: `Town ${i}`, lat: 20 + (i % 10), lng: 75 + (i % 10) }] });
  const saved = { ...window.everykm.store.getState().project, name: 'Crowded', trips: Array.from({ length: 301 }, (_, i) => trip(i)) };
  window.localStorage.setItem('everykm.project.v1', JSON.stringify(saved));
  window.localStorage.setItem('everykm.open.v1', 'first');
});
await crowded.goto('about:blank');
await crowded.goto(base, { waitUntil: 'load' });
await ready(crowded);
check('saved work past the trip limit is reopened whole', (await crowded.evaluate(() => window.everykm.store.getState().project.trips.length)) === 301);
await crowded.evaluate(() => window.everykm.store.getState().renameProject('Crowded, renamed'));
await crowded.waitForTimeout(700);
await crowded.goto('about:blank');
await crowded.goto(base, { waitUntil: 'load' });
await ready(crowded);
const kept = await crowded.evaluate(() => ({ name: window.everykm.store.getState().project.name, trips: window.everykm.store.getState().project.trips.length }));
check('editing it and reloading loses no trip', kept.name === 'Crowded, renamed' && kept.trips === 301, JSON.stringify(kept));
await crowded.evaluate(() => window.everykm.store.getState().duplicateTrip('t0'));
const grown = await crowded.evaluate(() => ({ trips: window.everykm.store.getState().project.trips.length, toast: window.everykm.store.getState().toast?.message ?? '' }));
check('a full map refuses one more trip and says why', grown.trips === 301 && /300 trips/.test(grown.toast), JSON.stringify(grown));
await crowded.close();

const waypoints = Array.from({ length: 201 }, (_, i) => `<wpt lat="${(28 + i * 0.0005).toFixed(5)}" lon="77.2"><name>W${i}</name></wpt>`).join('');
writeFileSync(join(dir, 'many-stops.gpx'), `<?xml version="1.0"?><gpx version="1.1">${waypoints}</gpx>`);
const tripsBefore = (await project()).trips.length;
await page.click('[data-tab="export"]');
await page.setInputFiles('input[data-action="import-file"]', join(dir, 'many-stops.gpx'));
await page.waitForTimeout(400);
const leftOut = await page.evaluate(() => window.everykm.store.getState().toast?.message ?? '');
check('a GPX route with more stops than a trip holds is left out whole, with the reason', (await project()).trips.length === tripsBefore && /more than 200 stops/.test(leftOut), leftOut);

const full = await context.newPage();
await full.goto(base, { waitUntil: 'load' });
await ready(full);
await full.click('[data-tab="trips"]');
const draft = 'One more: Delhi -> Agra (train)';
await full.fill('textarea[aria-label="Paste an itinerary"]', draft);
await full.getByRole('button', { name: 'Add to trips' }).click();
await full.waitForTimeout(600);
const refused = await full.evaluate(() => ({ trips: window.everykm.store.getState().project.trips.length, toast: window.everykm.store.getState().toast?.message ?? '', text: document.querySelector('textarea[aria-label="Paste an itinerary"]').value }));
check('a paste the map has no room for is refused, says why and keeps its text', refused.trips === 301 && /300 trips/.test(refused.toast) && refused.text === draft, JSON.stringify(refused));
await full.close();

// My maps: a link, a preset or an imported file opens as a map of its own and replaces nothing.
const own = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const mine = await own.newPage();
mine.on('pageerror', (e) => errors.push(`uncaught (my maps page): ${e.message}`));
const state = () => mine.evaluate(() => {
  const s = window.everykm.store.getState();
  return { id: s.mapId, name: s.project.name, trips: s.project.trips.length, others: s.maps.filter((m) => m.id !== s.mapId).map((m) => `${m.name}:${m.trips}`).sort() };
});
const reopen = async (url) => {
  await mine.goto('about:blank');
  await mine.goto(url, { waitUntil: 'load' });
  await ready(mine);
};
const rename = async (name) => {
  await mine.evaluate((n) => window.everykm.store.getState().renameProject(n), name);
  await mine.waitForTimeout(700);
};
await reopen(base);
await mine.fill('textarea[aria-label="Paste an itinerary"]', 'Delhi -> Agra (train)');
await mine.getByRole('button', { name: 'Build map' }).click();
await mine.waitForFunction(() => window.everykm.store.getState().project.trips.length === 1, null, { timeout: 15000 });
await rename('Mine');
const mineId = (await state()).id;

await reopen(link);
const opened = await state();
check('a share link opens as a new map and leaves the saved one alone', opened.trips === 5 && opened.id !== mineId && opened.others.join() === 'Mine:1', JSON.stringify(opened));
await rename('Shared, edited');
const sharedId = (await state()).id;
await reopen(base);
const afterEdit = await state();
check('editing the shared copy and reloading keeps both maps', afterEdit.id === sharedId && afterEdit.name === 'Shared, edited' && afterEdit.others.join() === 'Mine:1', JSON.stringify(afterEdit));

await mine.click('[data-tab="export"]');
await mine.click(`[data-open-map="${mineId}"]`);
const back = await state();
check('opening the saved map brings it back whole', back.id === mineId && back.name === 'Mine' && back.trips === 1 && back.others.join() === 'Shared, edited:5', JSON.stringify(back));
await mine.evaluate(() => window.everykm.store.getState().undo());
await rename('Mine, edited');
await reopen(base);
const identities = await state();
const sharedStill = await mine.evaluate((id) => window.everykm.store.getState().openMap(id) && window.everykm.store.getState().project.trips.length, sharedId);
check(
  'open, undo, edit and reload leave each map with its own contents',
  identities.id === mineId && identities.name === 'Mine, edited' && identities.trips === 1 && identities.others.join() === 'Shared, edited:5' && sharedStill === 5,
  `${JSON.stringify(identities)}, shared copy has ${sharedStill} trips`,
);

await mine.click('[data-preset="terrain"]');
const onPreset = await state();
await reopen(base);
const afterPreset = await state();
check(
  'a preset opens as a new map, and is not kept until it is edited',
  onPreset.id !== sharedId && onPreset.others.join() === 'Mine, edited:1,Shared, edited:5' && afterPreset.id === sharedId && afterPreset.others.join() === 'Mine, edited:1',
  `${JSON.stringify(onPreset)} then ${JSON.stringify(afterPreset)}`,
);

await mine.click('[data-tab="export"]');
await mine.setInputFiles('input[data-action="import-file"]', jsonPath);
await mine.waitForTimeout(500);
const imported = await state();
await reopen(base);
const importedSaved = await state();
check(
  'a project file opens as a third map and is saved at once',
  imported.id !== sharedId && imported.id !== mineId && importedSaved.id === imported.id && importedSaved.trips === 5 && importedSaved.others.join() === 'Mine, edited:1,Shared, edited:5',
  `${JSON.stringify(imported)} then, reloaded, ${JSON.stringify(importedSaved)}`,
);
await mine.click('[data-tab="export"]');
await mine.click(`[data-delete-map="${mineId}"]`);
const asked = await state();
await mine.click(`[data-delete-map="${mineId}"]`);
await reopen(base);
const deleted = await state();
check('deleting a map asks once more, then removes only that map for good', asked.others.length === 2 && deleted.id === imported.id && deleted.others.join() === 'Shared, edited:5', `${JSON.stringify(asked.others)} then, reloaded, ${JSON.stringify(deleted)}`);

// A lookup that answers after another map was opened must not add its trip to that map.
let release;
const held = new Promise((resolve) => { release = resolve; });
await mine.route('**/nominatim.openstreetmap.org/**', async (route) => {
  await held;
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: '31.1', lon: '77.17', name: 'Slowtown', display_name: 'Slowtown, India', address: { country_code: 'in' } }]) });
});
await mine.click('[data-tab="trips"]');
await mine.fill('textarea[aria-label="Paste an itinerary"]', 'Late: Delhi -> Slowtown Zzyzx (car)');
await mine.getByRole('button', { name: 'Add to trips' }).click();
await mine.waitForFunction(() => /Looking up/.test(document.body.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
await mine.evaluate((id) => window.everykm.store.getState().openMap(id), sharedId);
release();
await mine.waitForFunction(() => /another map/.test(window.everykm.store.getState().toast?.message ?? ''), null, { timeout: 10000 }).catch(() => {});
const late = await mine.evaluate(() => ({ trips: window.everykm.store.getState().project.trips.length, toast: window.everykm.store.getState().toast?.message ?? '' }));
await reopen(base);
const lateSaved = await state();
check(
  'a lookup that answers after another map was opened changes neither map',
  late.trips === 5 && /another map/.test(late.toast) && lateSaved.id === sharedId && lateSaved.trips === 5 && lateSaved.others.join() === 'Trip-by-Trip Dark Terrain:5',
  `${JSON.stringify(late)} then, reloaded, ${JSON.stringify(lateSaved)}`,
);
await mine.unroute('**/nominatim.openstreetmap.org/**');

// Leaving a map and coming straight back does not let the earlier lookup through either.
let releaseSecond;
const heldSecond = new Promise((resolve) => { releaseSecond = resolve; });
await mine.route('**/nominatim.openstreetmap.org/**', async (route) => {
  await heldSecond;
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: '31.2', lon: '77.3', name: 'Latetown', display_name: 'Latetown, India', address: { country_code: 'in' } }]) });
});
const otherId = (await mine.evaluate(() => window.everykm.store.getState().maps.map((m) => m.id))).find((id) => id !== sharedId);
await mine.click('[data-tab="trips"]');
await mine.fill('textarea[aria-label="Paste an itinerary"]', 'Later: Delhi -> Latetown Qwertz (car)');
await mine.getByRole('button', { name: 'Add to trips' }).click();
await mine.waitForFunction(() => /Looking up/.test(document.body.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
await mine.evaluate(([away, home]) => window.everykm.store.getState().openMap(away) && window.everykm.store.getState().openMap(home), [otherId, sharedId]);
releaseSecond();
await mine.waitForFunction(() => /another map/.test(window.everykm.store.getState().toast?.message ?? ''), null, { timeout: 10000 }).catch(() => {});
const returned = await mine.evaluate(() => ({ id: window.everykm.store.getState().mapId, trips: window.everykm.store.getState().project.trips.length, toast: window.everykm.store.getState().toast?.message ?? '' }));
await reopen(base);
const returnedSaved = await state();
check(
  'a lookup started before leaving a map and coming back is not applied',
  returned.id === sharedId && returned.trips === 5 && /another map/.test(returned.toast) && returnedSaved.id === sharedId && returnedSaved.trips === 5,
  `${JSON.stringify(returned)} then, reloaded, ${JSON.stringify(returnedSaved)}`,
);
await mine.unroute('**/nominatim.openstreetmap.org/**');

// A browser that is out of storage must keep saying the open map is not saved, not report success.
await mine.evaluate(() => {
  for (const [size, prefix] of [[1024 * 1024, 'fill-big-'], [16 * 1024, 'fill-mid-'], [256, 'fill-small-']]) {
    try {
      for (let i = 0; i < 100000; i++) window.localStorage.setItem(prefix + i, 'x'.repeat(size));
    } catch {
      // Full at this size; carry on with a smaller one.
    }
  }
});
const tooMany = { name: 'Crowded file', trips: Array.from({ length: 301 }, (_, i) => ({ mode: 'car', stops: [{ name: 'Delhi', lat: 28.61, lng: 77.21 }, { name: `Town ${i}`, lat: 20 + (i % 10), lng: 75 + (i % 10) }] })) };
writeFileSync(join(dir, 'crowded.json'), JSON.stringify(tooMany));
await mine.click('[data-tab="export"]');
await mine.setInputFiles('input[data-action="import-file"]', join(dir, 'crowded.json'));
await mine.waitForTimeout(500);
const outOfRoom = await mine.evaluate(() => ({ failed: window.everykm.store.getState().saveFailed, toast: window.everykm.store.getState().toast?.message ?? '', banner: !!document.querySelector('[data-unsaved]') }));
check('a file opened with no storage left is reported as not saved and as trimmed, and stays flagged', outOfRoom.failed && outOfRoom.banner && /not saved here/.test(outOfRoom.toast) && /1 trip past the first 300 did not fit/.test(outOfRoom.toast), JSON.stringify(outOfRoom));
await mine.evaluate(() => {
  for (let i = window.localStorage.length - 1; i >= 0; i--) {
    const key = window.localStorage.key(i);
    if (key?.startsWith('fill-')) window.localStorage.removeItem(key);
  }
});
await rename('Imported, saved at last');
const freed = await mine.evaluate(() => ({ failed: window.everykm.store.getState().saveFailed, banner: !!document.querySelector('[data-unsaved]') }));
await reopen(base);
const freedSaved = await state();
check('once there is room the map is saved and the flag goes', !freed.failed && !freed.banner && freedSaved.name === 'Imported, saved at last' && freedSaved.trips === 300, `${JSON.stringify(freed)} then, reloaded, ${JSON.stringify(freedSaved)}`);
await own.close();

// A trip that flies and then rides: the road route covers the ground legs only.
const fly = await context.newPage();
const routed = [];
await fly.route('**/router.project-osrm.org/**', (route) => {
  const stops = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()).split(';').map((pair) => pair.split(',').map(Number));
  routed.push(stops);
  // A road that bends between stops, so it is longer than the straight line.
  const line = stops.flatMap((stop, i) => (i === 0 ? [stop] : [[(stops[i - 1][0] + stop[0]) / 2 + 0.3, (stops[i - 1][1] + stop[1]) / 2], stop]));
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: 'Ok', routes: [{ geometry: { coordinates: line } }] }) });
});
await fly.goto(`${base}?preset=terrain`, { waitUntil: 'load' });
await ready(fly);
const flown = () => fly.evaluate(() => {
  const s = window.everykm.store.getState();
  const trip = s.project.trips[0];
  const compiled = window.everykm.runtime.stage.getItinerary().trips[0];
  return {
    toast: s.toast?.message ?? '',
    track: trip.track?.length ?? 0,
    legs: compiled.legs.map((leg) => ({ mode: leg.mode, km: Math.round(leg.km), points: leg.endIndex - leg.startIndex })),
    summary: [...document.querySelectorAll('button[aria-expanded]')].map((b) => b.textContent).join(' | '),
  };
});
const followRoads = async () => {
  await fly.evaluate(() => { const s = window.everykm.store.getState(); s.setExpanded(s.project.trips[0].id, true); });
  await fly.getByRole('button', { name: 'Follow roads' }).click();
};
await fly.fill('textarea[aria-label="Paste an itinerary"]', 'North: Delhi -> Agra (car) -> Leh (flight) -> Nubra Valley (bike) -> Pangong Tso (bike)');
await fly.getByRole('button', { name: 'Build map' }).click();
await fly.waitForFunction(() => window.everykm.store.getState().project.trips.length === 1);
const arcs = await flown();
await followRoads();
await fly.waitForFunction(() => !!window.everykm.store.getState().project.trips[0].track, null, { timeout: 20000 });
await fly.waitForTimeout(300);
const mixed = await flown();
await fly.waitForTimeout(1200);
check(
  'Follow roads asks the router for each ground stretch, never for the flight',
  routed.length === 2 && routed[0].length === 2 && routed[0].every(([, lat]) => lat < 30) && routed[1].length === 3 && routed[1].every(([, lat]) => lat > 33),
  JSON.stringify(routed),
);
check(
  'the flight stays an arc of the same length and the ground legs follow the road',
  mixed.legs[1].mode === 'plane' && mixed.legs[1].km === arcs.legs[1].km && mixed.legs[1].points > 2 && [0, 2, 3].every((i) => mixed.legs[i].km > arcs.legs[i].km),
  `${JSON.stringify(arcs.legs)} then ${JSON.stringify(mixed.legs)}`,
);
check('the message says flights stay as arcs, and the trip is marked as a road route', /Flights stay as arcs/.test(mixed.toast) && /road route/.test(mixed.summary), `${mixed.toast} | ${mixed.summary}`);
await fly.reload({ waitUntil: 'load' });
await ready(fly);
const mixedReloaded = await flown();
check('the mixed route is the same after a reload', JSON.stringify(mixedReloaded.legs) === JSON.stringify(mixed.legs) && mixedReloaded.track === mixed.track, JSON.stringify(mixedReloaded.legs));
await fly.getByRole('button', { name: 'Copy share link' }).click();
await fly.waitForTimeout(400);
const mixedLink = await fly.evaluate(() => navigator.clipboard.readText());
const linked = await context.newPage();
await linked.goto(mixedLink, { waitUntil: 'load' });
await ready(linked);
const mixedShared = await linked.evaluate(() => window.everykm.runtime.stage.getItinerary().trips[0].legs.map((leg) => ({ mode: leg.mode, km: Math.round(leg.km), points: leg.endIndex - leg.startIndex })));
await linked.close();
check('a share link carries the mixed route', JSON.stringify(mixedShared) === JSON.stringify(mixed.legs), JSON.stringify(mixedShared));
await fly.evaluate(() => { const s = window.everykm.store.getState(); s.setExpanded(s.project.trips[0].id, true); });
await fly.getByRole('button', { name: 'Reverse' }).click();
const reversed = await flown();
const shape = (legs) => legs.map((leg) => `${leg.mode} ${leg.km}`);
check('reversing the trip keeps the flight an arc and each road on its own legs', JSON.stringify(shape(reversed.legs)) === JSON.stringify(shape([...mixed.legs].reverse())) && reversed.track === mixed.track, JSON.stringify(reversed.legs));
await fly.getByRole('button', { name: 'Reverse' }).click();
await fly.selectOption('select[aria-label="Transport to stop 3"]', 'car');
const grounded = await flown();
check(
  'turning the flight into a road leg removes the route and says why',
  grounded.track === 0 && /Press Follow roads again/.test(grounded.toast) && grounded.legs[1].mode === 'car' && !/road route/.test(grounded.summary),
  `${grounded.track} points | ${grounded.toast}`,
);
for (const stop of [2, 3, 4, 5]) await fly.selectOption(`select[aria-label="Transport to stop ${stop}"]`, 'plane');
const routedBefore = routed.length;
await fly.getByRole('button', { name: 'Follow roads' }).click();
await fly.waitForTimeout(400);
const allAir = await flown();
check('a trip that only flies is not sent to the router, and says there is no road to follow', routed.length === routedBefore && allAir.track === 0 && /no road to follow/.test(allAir.toast), allAir.toast);
await fly.close();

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
