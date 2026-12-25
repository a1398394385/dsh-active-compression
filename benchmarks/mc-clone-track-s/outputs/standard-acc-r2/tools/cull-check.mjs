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
async function renderCamera(page, yaw, pitch) {
  return page.evaluate(async ({ yaw, pitch }) => {
    const y = window.mc.world.generator.heightAt(0, 0) + 12;
    window.mc.setCamera(0.5, y, 0.5, yaw, pitch);
    window.mc.renderNow();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.mc.renderNow();
    const stats = window.mc.stats().renderer;
    return {
      drawCalls: stats.drawCalls,
      quads: stats.quads,
      triangles: stats.triangles,
      visibleSections: stats.visibleSections,
      frustumCulled: stats.frustumCulled,
      distanceCulled: stats.distanceCulled,
    };
  }, { yaw, pitch });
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
  await waitPlaying(page, url);
  const normal = await renderCamera(page, 0, -12);
  log(`normal=${JSON.stringify(normal)}`);
  const lookUp = await renderCamera(page, 0, -89);
  log(`lookUp=${JSON.stringify(lookUp)}`);
  const lookUpDrop = normal.drawCalls > 0 ? (1 - lookUp.drawCalls / normal.drawCalls) * 100 : 0;
  const quadsDrop = normal.quads > 0 ? (1 - lookUp.quads / normal.quads) * 100 : 0;
  await page.evaluate(() => window.mc.setViewDistance(1));
  const near = await renderCamera(page, 0, -12);
  const nearInfo = await page.evaluate(() => window.mc.getVisibleSections());
  const maxNearSq = Math.max(...nearInfo.map((s) => s.minDistanceSq));
  log(`view1=${JSON.stringify(near)} maxMinDistanceSq=${maxNearSq} sections=${nearInfo.length}`);
  await page.evaluate(() => window.mc.setViewDistance(3));
  const restored = await renderCamera(page, 0, -12);
  log(`view3=${JSON.stringify(restored)}`);
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const pass =
    normal.quads > 0 &&
    lookUp.drawCalls <= Math.max(2, normal.drawCalls * 0.3) &&
    lookUp.quads <= normal.quads * 0.2 &&
    lookUp.frustumCulled > 0 &&
    lookUpDrop > 50 &&
    quadsDrop > 80 &&
    near.distanceCulled > 0 &&
    near.visibleSections < normal.visibleSections &&
    near.visibleSections > 0 &&
    maxNearSq <= 16 * 16 + 1e-6 &&
    restored.visibleSections > near.visibleSections &&
    restored.visibleSections === normal.visibleSections &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    normal,
    lookUp,
    lookUpDropPct: Number(lookUpDrop.toFixed(2)),
    quadsDropPct: Number(quadsDrop.toFixed(2)),
    viewDistance1: { ...near, maxMinDistanceSq: maxNearSq },
    restoredViewDistance3: restored,
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-027-cull.json', JSON.stringify(report, null, 2));
  log(`lookUp drawCalls drop=${lookUpDrop.toFixed(1)}% quads drop=${quadsDrop.toFixed(1)}% pass=${pass}`);
  log(pass ? 'CULL PASS' : 'CULL FAIL');
  if (!pass) exitCode = 1;
  await page.close();
} catch (error) {
  log(`CULL ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-027-cull.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
