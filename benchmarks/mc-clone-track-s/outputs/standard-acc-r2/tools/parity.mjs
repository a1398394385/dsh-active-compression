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
  { id: 'cam1', x: 0, z: 0, yaw: 0, pitch: -12 },
  { id: 'cam2', x: 8, z: 6, yaw: 120, pitch: -10 },
  { id: 'cam3', x: -10, z: 10, yaw: 240, pitch: -18 },
  { id: 'cam4', x: 12, z: -8, yaw: 45, pitch: -8 },
  { id: 'cam5', x: -8, z: -12, yaw: 300, pitch: -20 },
  { id: 'cam6', x: 4, z: 14, yaw: 180, pitch: -15 },
];

const lines = [];
function log(message) {
  lines.push(message);
  console.log(message);
}

async function waitPlaying(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.evaluate(() => new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(resolvePromise))));
}

async function setCameraAndWait(page, cam) {
  await page.evaluate(
    async ({ x, z, yaw, pitch }) => {
      const y = window.mc.world.generator.heightAt(x, z) + 12;
      window.mc.setCamera(x, y, z, yaw, pitch);
      window.mc.renderNow();
      await new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(resolvePromise)));
      window.mc.renderNow();
    },
    cam,
  );
  return page.evaluate(() => ({
    x: window.mc.camera.position.x,
    y: window.mc.camera.position.y,
    z: window.mc.camera.position.z,
    yaw: window.mc.camera.yawDeg,
    pitch: window.mc.camera.pitchDeg,
    mesh: window.mc.meshStats(),
    stats: window.mc.stats().renderer,
  }));
}

async function diffScreenshots(page, bufferA, bufferB) {
  const a = bufferA.toString('base64');
  const b = bufferB.toString('base64');
  return page.evaluate(
    async ({ a, b }) => {
      const load = (src) =>
        new Promise((resolvePromise, reject) => {
          const image = new Image();
          image.onload = () => resolvePromise(image);
          image.onerror = reject;
          image.src = src;
        });
      const [imgA, imgB] = await Promise.all([
        load(`data:image/png;base64,${a}`),
        load(`data:image/png;base64,${b}`),
      ]);
      if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
        return { diffPct: 100, width: imgA.width, height: imgA.height, diffPixels: -1 };
      }
      const canvasA = document.createElement('canvas');
      const canvasB = document.createElement('canvas');
      canvasA.width = imgA.width;
      canvasA.height = imgA.height;
      canvasB.width = imgB.width;
      canvasB.height = imgB.height;
      const ctxA = canvasA.getContext('2d');
      const ctxB = canvasB.getContext('2d');
      ctxA.drawImage(imgA, 0, 0);
      ctxB.drawImage(imgB, 0, 0);
      const dataA = ctxA.getImageData(0, 0, imgA.width, imgA.height).data;
      const dataB = ctxB.getImageData(0, 0, imgB.width, imgA.height).data;
      let diffPixels = 0;
      const total = imgA.width * imgA.height;
      let maxChannelDiff = 0;
      for (let i = 0; i < total; i++) {
        const offset = i * 4;
        const dr = Math.abs(dataA[offset] - dataB[offset]);
        const dg = Math.abs(dataA[offset + 1] - dataB[offset + 1]);
        const db = Math.abs(dataA[offset + 2] - dataB[offset + 2]);
        const maxDiff = Math.max(dr, dg, db);
        if (maxDiff > maxChannelDiff) maxChannelDiff = maxDiff;
        if (dr > 8 || dg > 8 || db > 8) diffPixels++;
      }
      return {
        diffPct: (diffPixels / total) * 100,
        width: imgA.width,
        height: imgA.height,
        diffPixels,
        maxChannelDiff,
      };
    },
    { a, b },
  );
}

const server = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/screenshots/parity', { recursive: true });
  browserHandle = await launchBrowser();
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  const greedyUrl = `${server.url}/?greedy=1&seed=12345&diag=1`;
  const plainUrl = `${server.url}/?greedy=0&seed=12345&diag=1`;
  const greedy = await openPage(browserHandle.browser, greedyUrl, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const plain = await openPage(browserHandle.browser, plainUrl, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await waitPlaying(greedy.page, greedyUrl);
  await waitPlaying(plain.page, plainUrl);
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const cameras = [];
  const screenshots = [];
  let maxDiffPct = 0;
  for (let i = 0; i < CAMERAS.length; i++) {
    const cam = CAMERAS[i];
    const greedyState = await setCameraAndWait(greedy.page, cam);
    const plainState = await setCameraAndWait(plain.page, cam);
    const greedyBuffer = await greedy.page.screenshot({ type: 'png' });
    const plainBuffer = await plain.page.screenshot({ type: 'png' });
    const greedyPath = `docs/screenshots/parity/greedy-${cam.id}.png`;
    const plainPath = `docs/screenshots/parity/plain-${cam.id}.png`;
    writeFileSync(greedyPath, greedyBuffer);
    writeFileSync(plainPath, plainBuffer);
    const diff = await diffScreenshots(comparePage, greedyBuffer, plainBuffer);
    const diffPct = Number(diff.diffPct.toFixed(4));
    if (diff.diffPct > maxDiffPct) maxDiffPct = diff.diffPct;
    const entry = {
      id: cam.id,
      x: cam.x,
      y: Number(greedyState.y.toFixed(3)),
      z: cam.z,
      yaw: cam.yaw,
      pitch: cam.pitch,
      diffPct,
      diffPixels: diff.diffPixels,
      maxChannelDiff: diff.maxChannelDiff,
      width: diff.width,
      height: diff.height,
      greedyQuads: greedyState.mesh.quads,
      plainQuads: plainState.mesh.quads,
      greedyTriangles: greedyState.mesh.triangles,
      plainTriangles: plainState.mesh.triangles,
      greedyScreenshot: greedyPath,
      plainScreenshot: plainPath,
    };
    cameras.push(entry);
    screenshots.push(greedyPath, plainPath);
    log(
      `camera=${cam.id} pos=(${cam.x},${entry.y},${cam.z}) yaw=${cam.yaw} pitch=${cam.pitch} ` +
        `diffPct=${entry.diffPct}% diffPixels=${diff.diffPixels} maxChannelDiff=${diff.maxChannelDiff} ` +
        `greedyQuads=${entry.greedyQuads} plainQuads=${entry.plainQuads} size=${diff.width}x${diff.height}`,
    );
  }
  const greedyStats = await greedy.page.evaluate(() => ({ mesh: window.mc.meshStats(), stats: window.mc.stats().renderer }));
  const plainStats = await plain.page.evaluate(() => ({ mesh: window.mc.meshStats(), stats: window.mc.stats().renderer }));
  const greedyQuads = greedyStats.mesh.quads;
  const plainQuads = plainStats.mesh.quads;
  const maxDiffPctNumber = Number(maxDiffPct.toFixed(4));
  const allSizesOk = cameras.every((c) => c.width === 1280 && c.height === 720);
  const errors = [...greedy.consoleErrors, ...greedy.pageErrors, ...plain.consoleErrors, ...plain.pageErrors];
  const pass = maxDiffPctNumber <= 1.0 && greedyQuads < plainQuads && allSizesOk && errors.length === 0;
  const report = {
    spec: 'P2-022',
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    seed: 12345,
    viewport: { width: 1280, height: 720 },
    diffThreshold: 8,
    maxDiffPct: maxDiffPctNumber,
    targetDiffPct: 0.5,
    greedyQuads,
    plainQuads,
    greedyTriangles: greedyStats.mesh.triangles,
    plainTriangles: plainStats.mesh.triangles,
    greedyDrawCalls: greedyStats.stats.drawCalls,
    plainDrawCalls: plainStats.stats.drawCalls,
    greedyPrograms: greedyStats.stats.programs,
    plainPrograms: plainStats.stats.programs,
    greedyTextures: greedyStats.stats.textures,
    plainTextures: plainStats.stats.textures,
    cameras,
    screenshots,
    pass,
  };
  writeFileSync('docs/perf/P2-022-greedy-parity.json', JSON.stringify(report, null, 2));
  log(
    `RESULT maxDiffPct=${maxDiffPctNumber}% greedyQuads=${greedyQuads} plainQuads=${plainQuads} ` +
      `reductionPct=${(((1 - greedyQuads / plainQuads) * 100)).toFixed(2)}% pass=${pass}`,
  );
  if (!pass) exitCode = 1;
  await comparePage.close();
  await greedy.page.close();
  await plain.page.close();
} catch (error) {
  log(`PARITY ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-022-greedy-parity.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await server.close();
}
process.exitCode = exitCode;
