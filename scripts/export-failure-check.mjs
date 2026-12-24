// Checks that failing map tiles cannot quietly produce a "successful" export.
// Usage: npx vite preview --port 4173 &   then   node scripts/export-failure-check.mjs [base url]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://localhost:4173/';
const TILES = /elevation-tiles-prod|tiles\.openfreemap\.org\/planet/;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'],
});

async function run(name, shouldFail) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  let seen = 0;
  let failed = 0;
  await page.route(TILES, (route) => {
    seen += 1;
    if (shouldFail(seen)) {
      failed += 1;
      return route.abort('failed');
    }
    return route.continue();
  });
  await page.goto(`${base}?preset=terrain&t=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.routereel?.runtime.stage, null, { timeout: 30000 });
  await page.evaluate(() => window.routereel.store.getState().updateSettings({ duration: 4, aspect: '1:1' }));
  await page.evaluate(() => window.routereel.runtime.stage.whenSettled(30000));
  await page.click('[data-tab="export"]');
  const started = Date.now();
  await page.click('[data-action="export-video"]');
  await page.waitForFunction(() => window.routereel.store.getState().exportState.status !== 'running', null, { timeout: 420000 });
  const state = await page.evaluate(() => {
    const s = window.routereel.store.getState().exportState;
    const stage = window.routereel.runtime.stage;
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
  return state;
}

const dead = await run('every tile request fails', () => true);
const deadOk = dead.status === 'error' && /tiles keep failing/i.test(dead.message ?? '') && !dead.stillExporting;
console.log(`${deadOk ? 'ok  ' : 'FAIL'} a dead tile server stops the export with a clear error and frees the preview`);

const flaky = await run('every third tile request fails', (n) => n % 3 === 0);
const flakyOk = flaky.status === 'done' && !flaky.stillExporting && (flaky.incompleteFrames === 0 || flaky.warningShown);
console.log(`${flakyOk ? 'ok  ' : 'FAIL'} a flaky tile server is retried; any frame left incomplete is reported (${flaky.incompleteFrames} of ${flaky.frames})`);

await browser.close();
process.exit(deadOk && flakyOk ? 0 : 1);
