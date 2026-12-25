#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';
process.env.HTTP_PROXY = '';
process.env.HTTPS_PROXY = '';

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';

const args = process.argv.slice(2);
const updateBaseline = args.includes('--update-baseline');

const SCENES = [
  { id: 'spawn-island', x: 0.5, z: 0.5, heightOffset: 12, yaw: 0, pitch: -12 },
  { id: 'spawn-seed12345', x: 4, z: 7, heightOffset: 12, yaw: 180, pitch: -15 },
  { id: 'cam-forest', x: -8, z: 7, heightOffset: 12, yaw: 120, pitch: -10 },
  { id: 'plains-view', x: -8, z: -8, heightOffset: 12, yaw: 45, pitch: -8 },
  { id: 'high-overview', x: 0.5, z: 0.5, heightOffset: 40, yaw: 240, pitch: 30 },
  { id: 'ao-corner', x: -6, z: -6, heightOffset: 12, yaw: 300, pitch: -20 },
];

const lines = [];
function log(message) { lines.push(message); console.log(message); }

async function captureScene(page, scene) {
  return page.evaluate(async (s) => {
    const y = window.mc.world.generator.heightAt(s.x, s.z) + s.heightOffset;
    window.mc.setCamera(s.x, y, s.z, s.yaw, s.pitch);
    window.mc.renderNow();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.mc.renderNow();
    return {
      y,
      biome: window.mc.world.generator.biomeSource.biomeNameAt(Math.floor(s.x), Math.floor(s.z)),
      stats: window.mc.stats().renderer,
    };
  }, scene);
}

async function diffImages(page, aBuf, bBuf, makeMask) {
  return page.evaluate(async ({ a, b, makeMask }) => {
    const load = (src) => new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = src; });
    const [imgA, imgB] = await Promise.all([load(`data:image/png;base64,${a}`), load(`data:image/png;base64,${b}`)]);
    if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
      return { diffPct: 100, width: imgA.width, height: imgA.height, diffPixels: -1, mask: '' };
    }
    const ca = document.createElement('canvas'); ca.width = imgA.width; ca.height = imgA.height;
    const cb = document.createElement('canvas'); cb.width = imgB.width; cb.height = imgB.height;
    const xa = ca.getContext('2d'); const xb = cb.getContext('2d');
    xa.drawImage(imgA, 0, 0); xb.drawImage(imgB, 0, 0);
    const da = xa.getImageData(0, 0, imgA.width, imgA.height);
    const db = xb.getImageData(0, 0, imgB.width, imgB.height);
    let diffPixels = 0;
    const total = imgA.width * imgA.height;
    const maskCanvas = makeMask ? document.createElement('canvas') : null;
    const maskCtx = maskCanvas ? maskCanvas.getContext('2d') : null;
    if (maskCanvas && maskCtx) {
      maskCanvas.width = imgA.width; maskCanvas.height = imgA.height;
      maskCtx.fillStyle = '#000';
      maskCtx.fillRect(0, 0, imgA.width, imgA.height);
      maskCtx.fillStyle = '#ff3030';
    }
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      if (Math.abs(da.data[o] - db.data[o]) > 8 || Math.abs(da.data[o + 1] - db.data[o + 1]) > 8 || Math.abs(da.data[o + 2] - db.data[o + 2]) > 8) {
        diffPixels++;
        if (maskCtx) maskCtx.fillRect(i % imgA.width, Math.floor(i / imgA.width), 1, 1);
      }
    }
    return {
      diffPct: (diffPixels / total) * 100,
      width: imgA.width,
      height: imgA.height,
      diffPixels,
      mask: maskCanvas ? maskCanvas.toDataURL('image/png') : '',
    };
  }, { a: aBuf.toString('base64'), b: bBuf.toString('base64'), makeMask });
}

const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/screenshots/baseline', { recursive: true });
  mkdirSync('docs/evidence/p2/visual6', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&seed=12345&view=3`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const sceneResults = [];
  if (updateBaseline) {
    for (const scene of SCENES) {
      const info = await captureScene(page, scene);
      const buffer = await page.screenshot({ type: 'png' });
      const baselinePath = `docs/screenshots/baseline/${scene.id}.png`;
      writeFileSync(baselinePath, buffer);
      const size = await page.evaluate(async (src) => {
        const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
        return { width: img.width, height: img.height };
      }, `data:image/png;base64,${buffer.toString('base64')}`);
      log(`baseline scene=${scene.id} camera=(${scene.x},${info.y.toFixed(2)},${scene.z}) yaw=${scene.yaw} pitch=${scene.pitch} biome=${info.biome} size=${size.width}x${size.height} path=${baselinePath}`);
      sceneResults.push({ id: scene.id, baselinePath, width: size.width, height: size.height, biome: info.biome, created: true });
    }
  } else {
    for (const scene of SCENES) {
      const info = await captureScene(page, scene);
      const currentBuffer = await page.screenshot({ type: 'png' });
      const currentPath = `docs/evidence/p2/visual6/${scene.id}-current.png`;
      writeFileSync(currentPath, currentBuffer);
      const info2 = await captureScene(page, scene);
      const rerunBuffer = await page.screenshot({ type: 'png' });
      const rerunPath = `docs/evidence/p2/visual6/${scene.id}-rerun.png`;
      writeFileSync(rerunPath, rerunBuffer);
      const rerunDiff = await diffImages(comparePage, currentBuffer, rerunBuffer, false);
      const baselinePath = `docs/screenshots/baseline/${scene.id}.png`;
      if (!existsSync(baselinePath)) throw new Error(`缺少视觉基线: ${baselinePath}（使用 --update-baseline 重建）`);
      const baselineBuffer = readFileSync(baselinePath);
      const baselineDiff = await diffImages(comparePage, currentBuffer, baselineBuffer, true);
      const diffMaskPath = `docs/evidence/p2/visual6/${scene.id}-diff.png`;
      if (baselineDiff.mask) writeFileSync(diffMaskPath, Buffer.from(baselineDiff.mask.split(',')[1] ?? '', 'base64'));
      const pass = rerunDiff.diffPct < 0.5 && baselineDiff.diffPct < 2.0 && baselineDiff.width >= 1280 && baselineDiff.height >= 720;
      sceneResults.push({
        id: scene.id,
        camera: { x: scene.x, y: Number(info.y.toFixed(3)), z: scene.z, yaw: scene.yaw, pitch: scene.pitch },
        biome: info.biome,
        width: baselineDiff.width,
        height: baselineDiff.height,
        sameBuildRerunDiffPct: Number(rerunDiff.diffPct.toFixed(4)),
        crossBuildBaselineDiffPct: Number(baselineDiff.diffPct.toFixed(4)),
        diffPixels: baselineDiff.diffPixels,
        baselinePath,
        currentPath,
        rerunPath,
        diffMaskPath,
        pass,
      });
      log(`scene=${scene.id} biome=${info.biome} sameBuildRerun=${rerunDiff.diffPct.toFixed(4)}% crossBuild=${baselineDiff.diffPct.toFixed(4)}% pass=${pass}`);
      void info2;
    }
  }
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const pass = sceneResults.every((s) => s.pass !== false) && errors.length === 0;
  const report = {
    spec: 'P2-030',
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    seed: 12345,
    resolution: { width: 1280, height: 720 },
    thresholds: { sameBuildRerunPct: 0.5, crossBuildRegressionPct: 2.0 },
    updatedBaseline: updateBaseline,
    scenes: sceneResults,
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-030-visual.json', JSON.stringify(report, null, 2));
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  log(updateBaseline ? `BASELINE UPDATED (${sceneResults.length} scenes)` : pass ? `VISUAL PASS (${sceneResults.length}/${sceneResults.length})` : 'VISUAL FAIL');
  if (!pass) exitCode = 1;
  await comparePage.close();
  await page.close();
} catch (error) {
  log(`VISUAL ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-030-visual.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
