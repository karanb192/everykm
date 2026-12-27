// Checks that failing map tiles cannot quietly produce a "successful" export.
// Usage: npx vite preview --port 4173 &   then   node scripts/export-failure-check.mjs [base url]
import { launchChrome } from './browser.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/';
// Tile files only: the vector source's metadata lives at /planet and must stay reachable.
const SOURCES = {
  elevation: /elevation-tiles-prod\/.*\.png/,
  vector: /tiles\.openfreemap\.org\/planet\/.*\.pbf/,
  imagery: /server\.arcgisonline\.com\/.*\/tile\//,
};
const sourceOf = (url) => Object.keys(SOURCES).find((name) => SOURCES[name].test(url));
const browser = await launchChrome();

/**
 * `failing(n, phase)` decides whether the nth tile request fails; phase is 'preview' until the
 * export starts. `noWebCodecs` hides the encoder so the real-time recording fallback runs.
 * `beforeExport` can change the project once the preview has settled.
 */
async function run(name, failing, { noWebCodecs = false, preset = 'terrain', beforeExport } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  if (noWebCodecs) await page.addInitScript(() => { delete window.VideoEncoder; });
  let phase = 'preview';
  let seen = 0;
  let failed = 0;
  const failedInPreview = new Map();
  const lost = {};
  const refetched = {};
  await page.route((url) => !!sourceOf(url.href), (route) => {
    seen += 1;
    const url = route.request().url();
    const source = sourceOf(url);
    if (failing(seen, phase)) {
      failed += 1;
      if (phase === 'preview') {
        failedInPreview.set(url, source);
        lost[source] = (lost[source] ?? 0) + 1;
      }
      return route.abort('failed');
    }
    if (phase === 'export' && failedInPreview.has(url)) refetched[source] = (refetched[source] ?? 0) + 1;
    return route.continue();
  });
  await page.goto(`${base}?preset=${preset}&t=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.everykm?.runtime.stage, null, { timeout: 30000 });
  await page.evaluate(() => window.everykm.store.getState().updateSettings({ duration: 4, aspect: '1:1' }));
  await page.evaluate(() => window.everykm.runtime.stage.whenSettled(30000));
  const failedBeforeExport = await page.evaluate(() => window.everykm.runtime.stage.failedTileCount());
  if (beforeExport) {
    phase = 'changed';
    await beforeExport(page);
    await page.waitForFunction(() => !!window.everykm?.runtime.stage, null, { timeout: 30000 });
    await page.evaluate(() => window.everykm.runtime.stage.whenSettled(30000));
  }
  await page.click('[data-tab="export"]');
  const started = Date.now();
  phase = 'export';
  await page.click('[data-action="export-video"]');
  await page.waitForFunction(() => window.everykm.store.getState().exportState.status !== 'running', null, { timeout: 420000 });
  const state = await page.evaluate(() => {
    const s = window.everykm.store.getState().exportState;
    const stage = window.everykm.runtime.stage;
    return {
      status: s.status,
      message: s.status === 'error' ? s.message : undefined,
      frames: s.status === 'done' ? s.file.frames : undefined,
      incompleteFrames: s.status === 'done' ? s.file.incompleteFrames : undefined,
      stillExporting: stage.isExporting,
      warningShown: !!document.querySelector('[data-export-warning]'),
    };
  });
  console.log(`${name}: ${JSON.stringify(state)} after ${((Date.now() - started) / 1000).toFixed(0)}s, ${failed}/${seen} tile requests failed`);
  await page.close();
  return { ...state, failedBeforeExport, lost, refetched };
}

const results = [];
const check = (ok, text) => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const tilesError = (state) => state.status === 'error' && /tiles keep failing/i.test(state.message ?? '') && !state.stillExporting;

const dead = await run('every tile request fails', () => true);
check(tilesError(dead), 'a dead tile server stops the export with a clear error and frees the preview');

const flaky = await run('every third tile request fails', (n) => n % 3 === 0);
check(
  flaky.status === 'done' && !flaky.stillExporting && (flaky.incompleteFrames === 0 || flaky.warningShown),
  `a flaky tile server is retried; any frame left incomplete is reported (${flaky.incompleteFrames} of ${flaky.frames})`,
);

const recovered = await run('tiles fail while previewing, then the connection comes back', (_n, phase) => phase === 'preview');
const everySourceRecovered = Object.keys(recovered.lost).length > 0 && Object.keys(recovered.lost).every((source) => (recovered.refetched[source] ?? 0) > 0);
check(
  recovered.failedBeforeExport > 0 && recovered.status === 'done' && recovered.incompleteFrames === 0 && everySourceRecovered,
  `tiles that failed before the export are downloaded again, for every source (failed ${JSON.stringify(recovered.lost)}, fetched again ${JSON.stringify(recovered.refetched)})`,
);

const switched = await run('satellite tiles fail, then the map style changes', (_n, phase) => phase === 'preview', {
  preset: 'globe',
  beforeExport: (page) => page.evaluate(() => window.everykm.store.getState().updateSettings({ mapStyle: 'dark-terrain', globe: false })),
});
check(
  switched.failedBeforeExport > 0 && switched.status === 'done' && switched.incompleteFrames === 0,
  `failures of a map style that is no longer shown do not count against the export (${switched.failedBeforeExport} had failed, ${switched.incompleteFrames} of ${switched.frames} frames incomplete)`,
);

const deadFallback = await run('every tile request fails, recording fallback', () => true, { noWebCodecs: true });
check(tilesError(deadFallback), 'the recording fallback also refuses to record a map that never loaded');

await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
