// Checks that failing map tiles cannot quietly produce a "successful" export.
// Usage: npx vite preview --port 4173 &   then   node scripts/export-failure-check.mjs [base url]
import { launchChrome } from './browser.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/';
const TILES = /elevation-tiles-prod|tiles\.openfreemap\.org\/planet/;
const browser = await launchChrome();

/**
 * `failing(n, phase)` decides whether the nth tile request fails; phase is 'preview' until the
 * export starts. `noWebCodecs` hides the encoder so the real-time recording fallback runs.
 */
async function run(name, failing, { noWebCodecs = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  if (noWebCodecs) await page.addInitScript(() => { delete window.VideoEncoder; });
  let phase = 'preview';
  let seen = 0;
  let failed = 0;
  const failedInPreview = new Set();
  let refetched = 0;
  await page.route(TILES, (route) => {
    seen += 1;
    const url = route.request().url();
    if (failing(seen, phase)) {
      failed += 1;
      if (phase === 'preview') failedInPreview.add(url);
      return route.abort('failed');
    }
    if (phase === 'export' && failedInPreview.has(url)) refetched += 1;
    return route.continue();
  });
  await page.goto(`${base}?preset=terrain&t=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.everykm?.runtime.stage, null, { timeout: 30000 });
  await page.evaluate(() => window.everykm.store.getState().updateSettings({ duration: 4, aspect: '1:1' }));
  await page.evaluate(() => window.everykm.runtime.stage.whenSettled(30000));
  const failedBeforeExport = await page.evaluate(() => window.everykm.runtime.stage.failedTileCount());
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
  return { ...state, failedBeforeExport, refetched };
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
check(
  recovered.failedBeforeExport > 0 && recovered.status === 'done' && recovered.incompleteFrames === 0 && recovered.refetched > 0,
  `tiles that failed before the export are downloaded again (${recovered.failedBeforeExport} had failed, ${recovered.refetched} fetched again)`,
);

const deadFallback = await run('every tile request fails, recording fallback', () => true, { noWebCodecs: true });
check(tilesError(deadFallback), 'the recording fallback also refuses to record a map that never loaded');

await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
