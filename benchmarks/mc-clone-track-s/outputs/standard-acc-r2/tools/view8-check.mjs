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
const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?view=8&diag=1&seed=12345`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(3500);
  const result = await page.evaluate(async () => {
    window.mc.setCamera(0.5, window.mc.world.generator.heightAt(0, 0) + 12, 0.5, 0, -12);
    window.mc.renderNow();
    await new Promise((r) => setTimeout(r, 1200));
    window.mc.renderNow();
    const stats = window.mc.stats().renderer;
    const visible = window.mc.getVisibleSections();
    const maxMinDistanceSq = visible.length > 0 ? Math.max(...visible.map((v) => v.minDistanceSq)) : 0;
    const mesh = window.mc.meshStats();
    return {
      bootMs: window.mc.bootMs,
      viewDistance: window.mc.renderer.viewDistance,
      stats,
      mesh,
      visibleSections: visible.length,
      maxMinDistanceSq,
      pending: window.mc.pendingQueue().length,
      loadedChunks: window.mc.world.stats().chunks,
    };
  });
  await page.screenshot({ path: 'docs/evidence/p2/p2-027-view8.png', type: 'png' });
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const gpu = browserHandle.renderEnv === 'gpu';
  const fpsOk = gpu ? result.stats.fps >= 59.5 : result.stats.frameMs < 500;
  const bootOk = gpu ? result.bootMs < 3000 : result.bootMs < 5000;
  const maxDistanceOk = result.maxMinDistanceSq <= 128 * 128 + 1e-6;
  const pass =
    result.viewDistance === 8 &&
    result.stats.quads > 0 &&
    result.stats.drawCalls > 0 &&
    maxDistanceOk &&
    fpsOk &&
    bootOk &&
    errors.length === 0;
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  log(`bootMs=${result.bootMs.toFixed(1)} viewDistance=${result.viewDistance} fps=${result.stats.fps.toFixed(1)} frameMs=${result.stats.frameMs.toFixed(2)} p95Ms=${result.stats.p95Ms.toFixed(2)}`);
  log(`drawCalls=${result.stats.drawCalls} quads=${result.stats.quads} visibleSections=${result.visibleSections} distanceCulled=${result.stats.distanceCulled} frustumCulled=${result.stats.frustumCulled} maxMinDistanceSq=${result.maxMinDistanceSq}`);
  log(`loadedChunks=${result.loadedChunks} mesh=${JSON.stringify(result.mesh)} pending=${result.pending} errors=${errors.length}`);
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    resolution: { width: 1280, height: 720 },
    bootMs: Number(result.bootMs.toFixed(2)),
    bootUnder3s: result.bootMs < 3000,
    fps: Number(result.stats.fps.toFixed(2)),
    frameMs: Number(result.stats.frameMs.toFixed(3)),
    p95Ms: Number(result.stats.p95Ms.toFixed(3)),
    drawCalls: result.stats.drawCalls,
    quads: result.stats.quads,
    triangles: result.stats.triangles,
    viewDistance: result.viewDistance,
    visibleSections: result.visibleSections,
    maxMinDistanceSq: result.maxMinDistanceSq,
    maxDistanceLimitSq: 128 * 128,
    distanceCulled: result.stats.distanceCulled,
    frustumCulled: result.stats.frustumCulled,
    loadedChunks: result.loadedChunks,
    meshSectionCount: result.mesh.sections,
    pendingQueue: result.pending,
    screenshot: 'docs/evidence/p2/p2-027-view8.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-027-view8.json', JSON.stringify(report, null, 2));
  writeFileSync('docs/evidence/p2/p2-033-view8.json', JSON.stringify(report, null, 2));
  log(pass ? 'VIEW8 PASS' : 'VIEW8 FAIL');
  if (!pass) exitCode = 1;
  await page.close();
} catch (error) {
  log(`VIEW8 ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-027-view8.log', `${lines.join('\n')}\n`);
  writeFileSync('docs/evidence/p2/p2-033-view8.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
