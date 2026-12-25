// Runs a real in-browser export against a served build and saves the file for inspection.
// Usage: node scripts/export-check.mjs "<url>" <out file without extension> ['<settings JSON patch>'] [fps]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { gl, launchChrome, webglRenderer } from './browser.mjs';

const [url, out, settingsPatch = '{"duration":6}', fps = '30'] = process.argv.slice(2);

// What the app says about an export is not proof. Decode the saved file and compare.
function probe(path, file) {
  let json;
  try {
    json = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,nb_read_frames', '-of', 'json', path], { encoding: 'utf8' });
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.log('skip the saved file was not decoded: ffprobe is not installed');
      return true;
    }
    console.log(`FAIL the saved file does not decode: ${String(error.stderr ?? error.message).trim().split('\n')[0]}`);
    return false;
  }
  const stream = JSON.parse(json).streams?.[0] ?? {};
  const frames = Number(stream.nb_read_frames);
  // The recording fallback counts drawn frames; the recorder may drop the last one.
  const framesOk = file.frameAccurate ? frames === file.frames : Math.abs(frames - file.frames) <= 2;
  const ok = stream.width === file.width && stream.height === file.height && framesOk;
  console.log(`${ok ? 'ok  ' : 'FAIL'} the saved file decodes as ${stream.codec_name} ${stream.width}x${stream.height} with ${frames} frames (the app reported ${file.width}x${file.height}, ${file.frames})`);
  return ok;
}
const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
// NO_WEBCODECS=1 hides the encoder so the MediaRecorder fallback is exercised instead.
if (process.env.NO_WEBCODECS) await page.addInitScript(() => { delete window.VideoEncoder; });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push(`pageerror ${e.message}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.everykm?.runtime.stage, null, { timeout: 30000 });
console.log(`WebGL (${gl}): ${await webglRenderer(page)}`);
await page.evaluate((patch) => window.everykm.store.getState().updateSettings(JSON.parse(patch)), settingsPatch);
await page.evaluate(() => window.everykm.runtime.stage.whenSettled(60000));
await page.click('[data-tab="export"]');
if (fps === '60') await page.getByRole('radio', { name: '60 fps' }).click();

// The preview must come back exactly where it was, both after a cancel and after a finished export.
const PARKED = 2;
const clocks = () => page.evaluate(() => ({ stage: window.everykm.runtime.stage.currentTime, player: window.everykm.player.getSnapshot().time, exporting: window.everykm.runtime.stage.isExporting }));
await page.evaluate((t) => { window.everykm.player.pause(); window.everykm.player.seek(t); }, PARKED);
await page.click('[data-action="export-video"]');
// The real-time fallback is over in seconds, so it is cancelled during its warm-up steps instead.
const cancelWhen = process.env.NO_WEBCODECS ? 'Step [2-9]\\d* of' : 'Frame [3-9]\\d* of';
await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector('[data-export-frames]')?.textContent ?? ''), cancelWhen, { timeout: 180000 });
const cancelAt = Date.now();
await page.getByRole('button', { name: 'Cancel export' }).click();
await page.waitForFunction(() => window.everykm.store.getState().exportState.status === 'idle', null, { timeout: 20000 });
const afterCancel = await clocks();
const cancelOk = Math.abs(afterCancel.stage - PARKED) < 0.01 && Math.abs(afterCancel.player - PARKED) < 0.01 && !afterCancel.exporting;
console.log(`${cancelOk ? 'ok  ' : 'FAIL'} cancel stops within ${((Date.now() - cancelAt) / 1000).toFixed(1)}s and restores the preview ${JSON.stringify(afterCancel)}`);

const started = Date.now();
await page.click('[data-action="export-video"]');
let lastLine = '';
let fileOk = false;
for (;;) {
  const status = await page.evaluate(() => window.everykm.store.getState().exportState.status);
  if (status !== 'running') break;
  const line = await page.locator('[data-export-frames]').textContent().catch(() => '');
  if (line && line !== lastLine && /0 of| (\d*00|\d*50) of/.test(line)) console.log(line.trim());
  lastLine = line;
  await page.waitForTimeout(500);
}
const state = await page.evaluate(() => {
  const s = window.everykm.store.getState().exportState;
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
  fileOk = probe(path, state.file);
}
// The real-time fallback must record at the chosen rate, not at the display's refresh rate.
let rateOk = true;
if (state.status === 'done' && !state.file.frameAccurate) {
  const wanted = (await page.evaluate(() => window.everykm.runtime.stage.duration)) * Number(fps);
  rateOk = Math.abs(state.file.frames - wanted) <= wanted * 0.15;
  console.log(`${rateOk ? 'ok  ' : 'FAIL'} fallback recorded ${state.file.frames} frames, about ${Math.round(wanted)} wanted`);
}
const afterExport = await clocks();
const restoreOk = Math.abs(afterExport.stage - PARKED) < 0.01 && Math.abs(afterExport.player - PARKED) < 0.01 && !afterExport.exporting;
console.log(`${restoreOk ? 'ok  ' : 'FAIL'} finished export restores the preview ${JSON.stringify(afterExport)}`);
const focusInside = await page.evaluate(() => !!document.activeElement?.closest('dialog'));
console.log(`${focusInside ? 'ok  ' : 'FAIL'} keyboard focus is inside the export dialog`);
console.log(logs.length ? `console errors:\n${logs.join('\n')}` : 'no console errors');
await browser.close();
process.exit(state.status === 'done' && fileOk && cancelOk && restoreOk && rateOk && focusInside && logs.length === 0 ? 0 : 1);
