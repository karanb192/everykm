// Captures the three reference screenshots from a served build and checks the page while doing it:
// no console errors, no uncaught exceptions, no failed tile requests, and a map that really drew.
// Usage: npm run build && npx vite preview --port 4173 &   then   npm run screenshots [-- <base url>]
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://localhost:4173/';
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots');
mkdirSync(outDir, { recursive: true });

const SHOTS = [
  { file: 'desktop-preset1-globe.png', query: '?preset=globe&t=0.55', viewport: { width: 1440, height: 900 }, scale: 1, expect: 'travel' },
  { file: 'mobile-preset2-terrain.png', query: '?preset=terrain&t=0.45', viewport: { width: 390, height: 844 }, scale: 2, mobile: true, expect: 'travel' },
  { file: 'end-card.png', query: '?preset=terrain&t=1', viewport: { width: 1440, height: 900 }, scale: 2, stageOnly: true, expect: 'end' },
];

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'],
});

let failed = false;
for (const shot of SHOTS) {
  const context = await browser.newContext({ viewport: shot.viewport, deviceScaleFactor: shot.scale, isMobile: !!shot.mobile, hasTouch: !!shot.mobile });
  const page = await context.newPage();
  const problems = [];
  let tileRequests = 0;
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`request failed: ${r.url().slice(0, 140)} (${r.failure()?.errorText})`));
  page.on('response', (r) => {
    if (/arcgisonline|openfreemap|elevation-tiles-prod/.test(r.url())) {
      tileRequests += 1;
      if (r.status() >= 400) problems.push(`tile HTTP ${r.status()}: ${r.url().slice(0, 140)}`);
    }
  });

  await page.goto(base + shot.query, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.routereel?.runtime.stage, null, { timeout: 30000 });
  if (shot.stageOnly) await page.evaluate(() => window.routereel.store.getState().setFocusMode(true));
  await page.evaluate(() => document.fonts.ready);
  const settled = await page.evaluate(() => window.routereel.runtime.stage.whenSettled(90000));
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => problems.push('network never went idle'));
  await page.evaluate(() => window.routereel.runtime.stage.whenSettled(30000));
  await page.waitForTimeout(700);

  const check = await page.evaluate(() => {
    const { runtime, player } = window.routereel;
    const stage = runtime.stage;
    const source = stage.map.getCanvas();
    const probe = document.createElement('canvas');
    probe.width = 96;
    probe.height = 96;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, 96, 96);
    const data = ctx.getImageData(0, 0, 96, 96).data;
    const colours = new Set();
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 200) opaque += 1;
      colours.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
    }
    return {
      settled: stage.isSettled(),
      mapErrors: stage.tileErrors,
      playing: player.getSnapshot().playing,
      time: Number(stage.currentTime.toFixed(2)),
      duration: stage.duration,
      distinctMapColours: colours.size,
      opaqueShare: Number((opaque / (96 * 96)).toFixed(2)),
      clock: document.querySelector('[data-clock]')?.textContent ?? '',
    };
  });
  if (!settled || !check.settled) problems.push('map did not finish loading');
  if (check.mapErrors > 0) problems.push(`${check.mapErrors} MapLibre errors`);
  if (check.distinctMapColours < 40) problems.push(`map looks blank (${check.distinctMapColours} distinct colours)`);
  if (tileRequests === 0) problems.push('no tile requests were made');

  const path = join(outDir, shot.file);
  if (shot.stageOnly) await page.locator('[data-stage]').screenshot({ path });
  else await page.screenshot({ path });
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${shot.file}  ${JSON.stringify({ ...check, tileRequests })}`);
  for (const p of problems.slice(0, 12)) console.log(`     ${p}`);
  if (problems.length) failed = true;
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
