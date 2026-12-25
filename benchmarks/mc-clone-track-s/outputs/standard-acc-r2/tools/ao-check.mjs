#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';
process.env.HTTP_PROXY = '';
process.env.HTTPS_PROXY = '';

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';

const CAMERAS = [
  { id: 'scene1', x: 0, z: 0, yaw: 0, pitch: -12 },
  { id: 'scene2', x: 8, z: 6, yaw: 120, pitch: -10 },
  { id: 'scene3', x: -10, z: 10, yaw: 240, pitch: -18 },
  { id: 'scene4', x: 12, z: -8, yaw: 45, pitch: -8 },
  { id: 'scene5', x: -8, z: -12, yaw: 300, pitch: -20 },
  { id: 'scene6', x: 4, z: 14, yaw: 180, pitch: -15 },
];
const lines = [];
function log(message) {
  lines.push(message);
  console.log(message);
}
async function waitPlaying(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
async function setCamera(page, cam) {
  await page.evaluate(
    async ({ x, z, yaw, pitch }) => {
      const y = window.mc.world.generator.heightAt(x, z) + 12;
      window.mc.setCamera(x, y, z, yaw, pitch);
      window.mc.renderNow();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.mc.renderNow();
    },
    cam,
  );
}
async function diffPct(page, aBuf, bBuf) {
  return page.evaluate(
    async ({ a, b }) => {
      const load = (src) => new Promise((resolvePromise, reject) => { const img = new Image(); img.onload = () => resolvePromise(img); img.onerror = reject; img.src = src; });
      const [imgA, imgB] = await Promise.all([load(`data:image/png;base64,${a}`), load(`data:image/png;base64,${b}`)]);
      const ca = document.createElement('canvas'); ca.width = imgA.width; ca.height = imgA.height;
      const cb = document.createElement('canvas'); cb.width = imgB.width; cb.height = imgB.height;
      const xa = ca.getContext('2d'); const xb = cb.getContext('2d');
      xa.drawImage(imgA, 0, 0); xb.drawImage(imgB, 0, 0);
      const da = xa.getImageData(0, 0, imgA.width, imgA.height).data;
      const db = xb.getImageData(0, 0, imgB.width, imgB.height).data;
      let diff = 0;
      const total = imgA.width * imgA.height;
      for (let i = 0; i < total; i++) {
        const o = i * 4;
        if (Math.abs(da[o] - db[o]) > 8 || Math.abs(da[o + 1] - db[o + 1]) > 8 || Math.abs(da[o + 2] - db[o + 2]) > 8) diff++;
      }
      return { diffPct: (diff / total) * 100, width: imgA.width, height: imgA.height, diffPixels: diff };
    },
    { a: aBuf.toString('base64'), b: bBuf.toString('base64') },
  );
}

const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2', { recursive: true });
  browserHandle = await launchBrowser();
  const smoothUrl = `${SERVER.url}/?greedy=1&smooth=1&seed=12345`;
  const smoothPage = await openPage(browserHandle.browser, smoothUrl, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await waitPlaying(smoothPage.page, smoothUrl);
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const scenes = [];
  let firstSmoothBuffer = null;
  for (const cam of CAMERAS) {
    await setCamera(smoothPage.page, cam);
    const a = await smoothPage.page.screenshot({ type: 'png' });
    if (!firstSmoothBuffer) firstSmoothBuffer = a;
    await setCamera(smoothPage.page, cam);
    const b = await smoothPage.page.screenshot({ type: 'png' });
    const diff = await diffPct(comparePage, a, b);
    const path = `docs/evidence/p2/p2-023-${cam.id}.png`;
    writeFileSync(path, a);
    scenes.push({ id: cam.id, diffPct: Number(diff.diffPct.toFixed(4)), diffPixels: diff.diffPixels, width: diff.width, height: diff.height, screenshot: path });
    log(`scene=${cam.id} rerunDiffPct=${diff.diffPct.toFixed(4)}% size=${diff.width}x${diff.height}`);
  }
  const flatUrl = `${SERVER.url}/?greedy=1&smooth=0&seed=12345`;
  const flatPage = await openPage(browserHandle.browser, flatUrl, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await waitPlaying(flatPage.page, flatUrl);
  await setCamera(flatPage.page, CAMERAS[0]);
  const flatBuffer = await flatPage.page.screenshot({ type: 'png' });
  writeFileSync('docs/evidence/p2/p2-023-smooth0.png', flatBuffer);
  const aoDiff = await diffPct(comparePage, firstSmoothBuffer, flatBuffer);
  log(`smoothVsFlat diffPct=${aoDiff.diffPct.toFixed(4)}% pixels=${aoDiff.diffPixels}`);
  const maxRerunDiff = Math.max(...scenes.map((s) => s.diffPct));
  const errors = [...smoothPage.consoleErrors, ...smoothPage.pageErrors, ...flatPage.consoleErrors, ...flatPage.pageErrors];
  const pass =
    maxRerunDiff < 0.5 &&
    aoDiff.diffPct > 0.5 &&
    scenes.every((s) => s.width === 1280 && s.height === 720) &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    smoothVsFlatDiffPct: Number(aoDiff.diffPct.toFixed(4)),
    smoothVsFlatDiffPixels: aoDiff.diffPixels,
    maxSceneRerunDiffPct: maxRerunDiff,
    scenes,
    smoothScreenshot: 'docs/evidence/p2/p2-023-scene1.png',
    flatScreenshot: 'docs/evidence/p2/p2-023-smooth0.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-023-ao.json', JSON.stringify(report, null, 2));
  log(`RESULT maxSceneRerunDiffPct=${maxRerunDiff}% smoothVsFlat=${aoDiff.diffPct.toFixed(4)}% pass=${pass}`);
  log(pass ? 'AO PASS' : 'AO FAIL');
  if (!pass) exitCode = 1;
  await comparePage.close();
  await smoothPage.page.close();
  await flatPage.page.close();
} catch (error) {
  log(`AO ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-023-ao.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
