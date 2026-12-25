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
  { id: 'g2-scene-1', x: 0.5, z: 0.5, heightOffset: 12, yaw: 15, pitch: -12 },
  { id: 'g2-scene-2', x: 3, z: 6, heightOffset: 12, yaw: 195, pitch: -14 },
  { id: 'g2-scene-3', x: -8, z: 6, heightOffset: 12, yaw: 130, pitch: -9 },
  { id: 'g2-scene-4', x: -7, z: -7, heightOffset: 12, yaw: 55, pitch: -7 },
  { id: 'g2-scene-5', x: 0.5, z: 0.5, heightOffset: 42, yaw: 255, pitch: 31 },
  { id: 'g2-scene-6', x: -5, z: -5, heightOffset: 12, yaw: 310, pitch: -21 },
];
const lines = [];
function log(message) { lines.push(message); console.log(message); }
async function diffPct(page, aBuf, bBuf) {
  return page.evaluate(async ({ a, b }) => {
    const load = (src) => new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = src; });
    const [imgA, imgB] = await Promise.all([load(`data:image/png;base64,${a}`), load(`data:image/png;base64,${b}`)]);
    if (imgA.width !== imgB.width || imgA.height !== imgB.height) return { diffPct: 100, width: imgA.width, height: imgA.height, diffPixels: -1 };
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
async function capture(page, cam) {
  return page.evaluate(async (c) => {
    const y = window.mc.world.generator.heightAt(c.x, c.z) + c.heightOffset;
    window.mc.setCamera(c.x, y, c.z, c.yaw, c.pitch);
    window.mc.renderNow();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.mc.renderNow();
    return y;
  }, cam);
}

const G2 = 'docs/evidence/phase-gates/G2';
const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync(G2, { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&seed=12345&view=3`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
  const glInfo = await page.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 1200));
    const renderer = window.mc.renderer;
    const gl = renderer.gl;
    renderer.render();
    const glError = gl.getError();
    const ctxAttrs = gl.getContextAttributes();
    return {
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      glVersion: renderer.glVersion,
      rendererInfo: renderer.rendererInfo,
      contextAttributes: ctxAttrs,
      glError,
      rendererErrors: renderer.errors,
      programs: renderer.stats.programs,
      textures: renderer.stats.textures,
      drawCalls: renderer.stats.drawCalls,
      quads: renderer.stats.quads,
      fps: renderer.stats.fps,
      frameMs: renderer.stats.frameMs,
      p95Ms: renderer.stats.p95Ms,
      bootMs: window.mc.bootMs,
      canvas: { width: renderer.canvas.width, height: renderer.canvas.height },
      state: window.mc.state(),
    };
  });
  log(`WebGL2=${glInfo.webgl2} glVersion="${glInfo.glVersion}" renderer="${glInfo.rendererInfo}" glError=${glInfo.glError} rendererErrors=${glInfo.rendererErrors}`);
  log(`bootMs=${glInfo.bootMs.toFixed(1)} fps=${glInfo.fps.toFixed(1)} frameMs=${glInfo.frameMs.toFixed(2)} p95Ms=${glInfo.p95Ms.toFixed(2)} programs=${glInfo.programs} textures=${glInfo.textures} drawCalls=${glInfo.drawCalls} quads=${glInfo.quads} canvas=${glInfo.canvas.width}x${glInfo.canvas.height}`);
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const scenes = [];
  let maxRerunDiff = 0;
  for (const cam of CAMERAS) {
    await capture(page, cam);
    const bufferA = await page.screenshot({ type: 'png' });
    await capture(page, cam);
    const bufferB = await page.screenshot({ type: 'png' });
    const path = `${G2}/${cam.id}.png`;
    writeFileSync(path, bufferA);
    const diff = await diffPct(comparePage, bufferA, bufferB);
    if (diff.diffPct > maxRerunDiff) maxRerunDiff = diff.diffPct;
    scenes.push({ id: cam.id, camera: { ...cam, y: 0 }, diffPct: Number(diff.diffPct.toFixed(4)), diffPixels: diff.diffPixels, width: diff.width, height: diff.height, screenshot: path });
    log(`scene=${cam.id} rerunDiffPct=${diff.diffPct.toFixed(4)}% size=${diff.width}x${diff.height} path=${path}`);
  }
  const glErrorAfter = await page.evaluate(() => window.mc.renderer.gl.getError());
  const rendererErrorsAfter = await page.evaluate(() => window.mc.renderer.errors);
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const gpu = browserHandle.renderEnv === 'gpu';
  const pass =
    glInfo.webgl2 &&
    glInfo.glVersion.startsWith('WebGL 2.0') &&
    glInfo.glError === 0 &&
    glErrorAfter === 0 &&
    glInfo.rendererErrors === 0 &&
    rendererErrorsAfter === 0 &&
    glInfo.canvas.width === 1280 &&
    glInfo.canvas.height === 720 &&
    maxRerunDiff < 0.5 &&
    scenes.length === 6 &&
    scenes.every((s) => s.width === 1280 && s.height === 720) &&
    (gpu ? glInfo.fps >= 59.5 : glInfo.frameMs < 500) &&
    (gpu ? glInfo.bootMs < 3000 : glInfo.bootMs < 5000) &&
    errors.length === 0;
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    webgl2: glInfo.webgl2,
    glVersion: glInfo.glVersion,
    glErrorInit: glInfo.glError,
    glErrorAfterScenes: glErrorAfter,
    shaderErrors: glInfo.rendererErrors + rendererErrorsAfter,
    contextAttributes: glInfo.contextAttributes,
    resolution: { width: 1280, height: 720 },
    bootMs: Number(glInfo.bootMs.toFixed(2)),
    fps: Number(glInfo.fps.toFixed(2)),
    frameMs: Number(glInfo.frameMs.toFixed(3)),
    p95Ms: Number(glInfo.p95Ms.toFixed(3)),
    programs: glInfo.programs,
    textures: glInfo.textures,
    drawCalls: glInfo.drawCalls,
    quads: glInfo.quads,
    sceneRerunMaxDiffPct: Number(maxRerunDiff.toFixed(4)),
    scenes,
    screenshots: scenes.map((s) => s.screenshot),
    consoleErrors: errors,
  };
  writeFileSync(`${G2}/gl-evidence.json`, JSON.stringify(report, null, 2));
  log(`sceneRerunMaxDiffPct=${maxRerunDiff.toFixed(4)}% glErrorAfter=${glErrorAfter} shaderErrors=${report.shaderErrors} pass=${pass}`);
  log(pass ? 'G2 EVIDENCE PASS' : 'G2 EVIDENCE FAIL');
  if (!pass) exitCode = 1;
  await comparePage.close();
  await page.close();
} catch (error) {
  log(`G2 EVIDENCE ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync(`${G2}/gl-webgl-e2e.log`, `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
