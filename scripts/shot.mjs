// Development helper: load the app at a URL, wait for the map to settle, save a screenshot.
// Usage: node scripts/shot.mjs "<url>" <out.png> [width] [height] [deviceScaleFactor] [clip=stage]
import { chromium } from 'playwright-core';

const [url, out, width = '1440', height = '900', dpr = '1', clip = ''] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: +width, height: +height }, deviceScaleFactor: +dpr });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', (r) => logs.push(`[requestfailed] ${r.url().slice(0, 120)} ${r.failure()?.errorText}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.routereel?.runtime.stage, null, { timeout: 30000 });
const settled = await page.evaluate(() => window.routereel.runtime.stage.whenSettled(60000));
await page.waitForTimeout(600);
const info = await page.evaluate(() => {
  const s = window.routereel.runtime.stage;
  return { settled: s.isSettled(), tileErrors: s.tileErrors, time: s.currentTime, duration: s.duration, canvas: [s.map.getCanvas().width, s.map.getCanvas().height] };
});
if (clip === 'stage') await page.locator('[data-stage]').screenshot({ path: out });
else await page.screenshot({ path: out });
console.log(JSON.stringify({ settled, ...info }));
console.log(logs.slice(0, 20).join('\n') || 'no console errors or warnings');
await browser.close();
