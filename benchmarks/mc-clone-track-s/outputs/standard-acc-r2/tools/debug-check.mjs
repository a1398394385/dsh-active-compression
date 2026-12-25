#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';
process.env.HTTP_PROXY = '';
process.env.HTTPS_PROXY = '';

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';

const MODES = ['wireframe', 'chunk_borders', 'light', 'normals'];
const lines = [];
function log(message) { lines.push(message); console.log(message); }
async function diffPct(page, aBuf, bBuf) {
  return page.evaluate(async ({ a, b }) => {
    const load = (src) => new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = src; });
    const [imgA, imgB] = await Promise.all([load(`data:image/png;base64,${a}`), load(`data:image/png;base64,${b}`)]);
    const ca = document.createElement('canvas'); ca.width = imgA.width; ca.height = imgA.height;
    const cb = document.createElement('canvas'); cb.width = imgB.width; cb.height = imgB.height;
    const xa = ca.getContext('2d'); const xb = cb.getContext('2d');
    xa.drawImage(imgA, 0, 0); xb.drawImage(imgB, 0, 0);
    const da = xa.getImageData(0, 0, imgA.width, imgA.height).data;
    const db = xb.getImageData(0, 0, imgB.width, imgB.height).data;
    let diff = 0; const total = imgA.width * imgA.height;
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      if (Math.abs(da[o] - db[o]) > 8 || Math.abs(da[o + 1] - db[o + 1]) > 8 || Math.abs(da[o + 2] - db[o + 2]) > 8) diff++;
    }
    return { diffPct: (diff / total) * 100, width: imgA.width, height: imgA.height, diffPixels: diff };
  }, { a: aBuf.toString('base64'), b: bBuf.toString('base64') });
}
async function capture(page) {
  await page.evaluate(async () => {
    window.mc.renderNow();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.mc.renderNow();
  });
  return page.screenshot({ type: 'png' });
}

const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&seed=12345`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.evaluate(async () => {
    const y = window.mc.world.generator.heightAt(0, 0) + 12;
    window.mc.setCamera(0.5, y, 0.5, 0, -12);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const defaultA = await capture(page);
  const defaultB = await capture(page);
  writeFileSync('docs/evidence/p2/p2-029-default.png', defaultA);
  writeFileSync('docs/evidence/p2/p2-029-default-b.png', defaultB);
  const defaultDiff = await diffPct(comparePage, defaultA, defaultB);
  log(`default rerun diffPct=${defaultDiff.diffPct.toFixed(4)}% size=${defaultDiff.width}x${defaultDiff.height}`);
  const modeResults = [];
  for (const mode of MODES) {
    const applied = await page.evaluate((m) => window.mc.setDebugMode(m), mode);
    const state = await page.evaluate(() => window.mc.getDebugMode());
    const buffer = await capture(page);
    const path = `docs/evidence/p2/p2-029-${mode}.png`;
    writeFileSync(path, buffer);
    const diff = await diffPct(comparePage, defaultA, buffer);
    modeResults.push({ mode, applied, state, diffPct: Number(diff.diffPct.toFixed(4)), diffPixels: diff.diffPixels, width: diff.width, height: diff.height, screenshot: path });
    log(`mode=${mode} applied=${applied} state=${JSON.stringify(state)} diffPct=${diff.diffPct.toFixed(4)}% pixels=${diff.diffPixels} size=${diff.width}x${diff.height}`);
  }
  const invalid = await page.evaluate(() => {
    const applied = window.mc.setDebugMode('not-a-mode');
    return { applied, state: window.mc.getDebugMode() };
  });
  const offBuffer = await capture(page);
  const offDiff = await diffPct(comparePage, defaultA, offBuffer);
  const overlayState = await page.evaluate(() => {
    window.mc.setDebugMode('off');
    window.mc.setChunkBorders(true);
    return window.mc.getDebugMode();
  });
  log(`invalid applied=${invalid.applied} state=${JSON.stringify(invalid.state)} offDiffPct=${offDiff.diffPct.toFixed(4)}% overlay=${JSON.stringify(overlayState)}`);
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const pass =
    defaultDiff.diffPct < 0.5 &&
    modeResults.every((m) => m.diffPct > 1.0 && m.width === 1280 && m.height === 720) &&
    invalid.applied === 'off' &&
    invalid.state.mode === 'off' &&
    invalid.state.chunkBorders === false &&
    offDiff.diffPct < 0.5 &&
    overlayState.mode === 'off' &&
    overlayState.chunkBorders === true &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    defaultRerunDiffPct: Number(defaultDiff.diffPct.toFixed(4)),
    modes: modeResults,
    invalidMode: invalid,
    offDiffPct: Number(offDiff.diffPct.toFixed(4)),
    independentOverlay: overlayState,
    screenshotDefault: 'docs/evidence/p2/p2-029-default.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-029-debug.json', JSON.stringify(report, null, 2));
  log(pass ? 'DEBUG PASS' : 'DEBUG FAIL');
  if (!pass) exitCode = 1;
  await comparePage.close();
  await page.close();
} catch (error) {
  log(`DEBUG ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-029-debug.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
