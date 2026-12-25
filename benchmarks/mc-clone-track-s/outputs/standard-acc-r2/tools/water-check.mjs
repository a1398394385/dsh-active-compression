#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';
process.env.HTTP_PROXY = '';
process.env.HTTPS_PROXY = '';

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';

const lines = [];
function log(message) { lines.push(message); console.log(message); }
async function waitPlaying(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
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
async function setupScene(page) {
  return page.evaluate(async () => {
    const w = window.mc.world;
    let water = null;
    for (let r = 0; r <= 28 && !water; r++) {
      for (let x = -r; x <= r && !water; x++) {
        for (let z = -r; z <= r && !water; z++) {
          if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
          for (let y = 58; y <= 63; y++) {
            const b = w.getBlock(x, y, z);
            if (b === 'water' || b === 'mc:water') { water = { x, y, z }; break; }
          }
        }
      }
    }
    if (!water) throw new Error('未找到附近水域');
    const wx = water.x;
    const wz = water.z;
    for (let dx = 0; dx <= 1; dx++) {
      for (let dz = 0; dz <= 1; dz++) {
        window.mc.setBlock(wx + dx, 64, wz + dz, 'glass');
      }
    }
    window.mc.setBlock(wx + 1, 64, wz, 'glass');
    window.mc.drainMeshQueue();
    window.mc.setCamera(wx + 0.5, 68, wz - 3.5, 0, 48);
    window.mc.renderNow();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.mc.renderNow();
    const order = window.mc.getSemiOrder();
    return { water, order, stats: window.mc.stats().renderer };
  });
}

const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&seed=12345`;
  const pageA = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await waitPlaying(pageA.page, url);
  const sceneA = await setupScene(pageA.page);
  const bufA = await pageA.page.screenshot({ type: 'png' });
  writeFileSync('docs/evidence/p2/p2-025-water.png', bufA);
  const pageB = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await waitPlaying(pageB.page, url);
  const sceneB = await setupScene(pageB.page);
  const bufB = await pageB.page.screenshot({ type: 'png' });
  writeFileSync('docs/evidence/p2/p2-025-water-b.png', bufB);
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const diff = await diffPct(comparePage, bufA, bufB);
  let sortedOk = true;
  for (let i = 1; i < sceneA.order.length; i++) {
    if (sceneA.order[i - 1].distanceSq < sceneA.order[i].distanceSq) sortedOk = false;
  }
  const errors = [...pageA.consoleErrors, ...pageA.pageErrors, ...pageB.consoleErrors, ...pageB.pageErrors];
  const pass =
    diff.diffPct < 0.5 &&
    sceneA.order.length > 0 &&
    sortedOk &&
    sceneA.water.x === sceneB.water.x &&
    sceneA.water.z === sceneB.water.z &&
    diff.width === 1280 &&
    diff.height === 720 &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  log(`water=${JSON.stringify(sceneA.water)} glassPlaced semiOrderCount=${sceneA.order.length} sortedFarFirst=${sortedOk}`);
  log(`semiOrder=${JSON.stringify(sceneA.order.slice(0, 4))}`);
  log(`diffPct=${diff.diffPct.toFixed(4)}% diffPixels=${diff.diffPixels} size=${diff.width}x${diff.height} stats.quads=${sceneA.stats.quads} drawCalls=${sceneA.stats.drawCalls}`);
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    water: sceneA.water,
    glassBlocksPlaced: 4,
    semiOrderCount: sceneA.order.length,
    semiOrderTop: sceneA.order.slice(0, 8),
    sortedFarFirst: sortedOk,
    diffPct: Number(diff.diffPct.toFixed(4)),
    diffPixels: diff.diffPixels,
    width: diff.width,
    height: diff.height,
    screenshot: 'docs/evidence/p2/p2-025-water.png',
    screenshotRerun: 'docs/evidence/p2/p2-025-water-b.png',
    stats: { quads: sceneA.stats.quads, drawCalls: sceneA.stats.drawCalls, chunks: sceneA.stats.chunks, sections: sceneA.stats.sections },
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-025-water.json', JSON.stringify(report, null, 2));
  log(pass ? 'WATER PASS' : 'WATER FAIL');
  if (!pass) exitCode = 1;
  await comparePage.close();
  await pageA.page.close();
  await pageB.page.close();
} catch (error) {
  log(`WATER ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-025-water.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
