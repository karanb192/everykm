// One Chrome launcher for every check script.
// CHROME_PATH picks the binary. GL=software forces SwiftShader (a box with no GPU);
// GL=hardware uses the machine's GPU. The default is hardware on macOS and software elsewhere.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const SOFTWARE = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'];
const HARDWARE = ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'];

export const gl = process.env.GL ?? (process.platform === 'darwin' ? 'hardware' : 'software');

export function launchChrome() {
  const executablePath = process.env.CHROME_PATH ?? CANDIDATES.find((path) => existsSync(path));
  if (!executablePath) throw new Error('Chrome not found. Set CHROME_PATH to its binary.');
  return chromium.launch({ executablePath, args: gl === 'software' ? SOFTWARE : HARDWARE });
}

/** False when a run that asked for the GPU was given a software renderer, so its result says nothing about hardware. */
export function rendererMatches(renderer) {
  return gl !== 'hardware' || !/swiftshader|llvmpipe|software|unknown/i.test(renderer);
}

// The WebGL renderer string says whether a run really used the GPU.
export function webglRenderer(page) {
  return page.evaluate(() => {
    const context = document.createElement('canvas').getContext('webgl2');
    const info = context?.getExtension('WEBGL_debug_renderer_info');
    return info ? context.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
}
