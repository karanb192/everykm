// Development helper: capture the stage at several moments and tile them into one contact sheet.
// Usage: node scripts/contact.mjs "<url>" <out.jpg> "<comma-separated progress values>" [columns] ['<settings JSON patch>']
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [url, out, list = '0.05,0.2,0.35,0.5,0.65,0.8,0.92,1', columns = '4', settingsPatch = ''] = process.argv.slice(2);
const times = list.split(',').map(Number);
const dir = mkdtempSync(join(tmpdir(), 'rr-contact-'));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push(`pageerror ${e.message}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.routereel?.runtime.stage, null, { timeout: 30000 });
await page.evaluate((patch) => {
  window.routereel.player.pause();
  window.routereel.store.getState().setFocusMode(true);
  if (patch) window.routereel.store.getState().updateSettings(JSON.parse(patch));
}, settingsPatch);
await page.waitForTimeout(500);
for (const [i, t] of times.entries()) {
  await page.evaluate(async (p) => {
    const { player, runtime } = window.routereel;
    player.seek(p * runtime.stage.duration);
    await runtime.stage.whenSettled(60000);
  }, t);
  await page.waitForTimeout(350);
  await page.locator('[data-stage]').screenshot({ path: join(dir, `f${String(i).padStart(3, '0')}.jpg`), type: 'jpeg', quality: 93 });
}
const box = await page.locator('[data-stage]').boundingBox();
await browser.close();
const rows = Math.ceil(times.length / +columns);
// Every tile is forced to one size: a one-pixel difference between captures would reset the tile filter.
const tileHeight = box.width > box.height ? 480 : 860;
const tileWidth = Math.round((tileHeight * box.width) / box.height / 2) * 2;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1', '-i', join(dir, 'f%03d.jpg'), '-vf', `scale=${tileWidth}:${tileHeight},setsar=1,tile=${columns}x${rows}:padding=6`, '-frames:v', '1', '-q:v', '3', out]);
console.log('wrote', out, logs.length ? `\nerrors:\n${logs.join('\n')}` : '(no console errors)');
