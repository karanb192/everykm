// Runs a real in-browser export against a served build and saves the file for inspection.
// Usage: node scripts/export-check.mjs "<url>" <out file without extension> ['<settings JSON patch>'] [fps]
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [url, out, settingsPatch = '{"duration":6}', fps = '30'] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push(`pageerror ${e.message}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.routereel?.runtime.stage, null, { timeout: 30000 });
await page.evaluate((patch) => window.routereel.store.getState().updateSettings(JSON.parse(patch)), settingsPatch);
await page.evaluate(() => window.routereel.runtime.stage.whenSettled(60000));
await page.click('[data-tab="export"]');
if (fps === '60') await page.getByRole('radio', { name: '60 fps' }).click();
const started = Date.now();
await page.click('[data-action="export-video"]');
let lastLine = '';
for (;;) {
  const status = await page.evaluate(() => window.routereel.store.getState().exportState.status);
  if (status !== 'running') break;
  const line = await page.locator('[data-export-frames]').textContent().catch(() => '');
  if (line && line !== lastLine && /0 of| (\d*00|\d*50) of/.test(line)) console.log(line.trim());
  lastLine = line;
  await page.waitForTimeout(500);
}
const state = await page.evaluate(() => {
  const s = window.routereel.store.getState().exportState;
  return s.status === 'done' ? { status: s.status, file: s.file } : { status: s.status, message: s.message };
});
console.log(JSON.stringify(state), `in ${((Date.now() - started) / 1000).toFixed(1)}s`);
if (state.status === 'done') {
  const base64 = await page.evaluate(async (blobUrl) => {
    const buffer = await (await fetch(blobUrl)).arrayBuffer();
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }, state.file.url);
  const path = `${out}.${state.file.filename.split('.').pop()}`;
  writeFileSync(path, Buffer.from(base64, 'base64'));
  console.log('saved', path);
}
console.log(logs.length ? `console errors:\n${logs.join('\n')}` : 'no console errors');
await browser.close();
process.exit(state.status === 'done' ? 0 : 1);
