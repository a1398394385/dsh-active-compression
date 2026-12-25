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
  const url = `${SERVER.url}/?diag=1&seed=12345&view=3&ui=profiler`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  const forceGC = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(150);
    await cdp.send('HeapProfiler.collectGarbage');
  };
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);
  await page.evaluate(() => window.mc.setF3(true));
  await page.waitForTimeout(350);
  const prewarm = await page.evaluate(() => {
    const stats = window.mc.stats().renderer;
    const streamer = window.mc.streamerStats();
    const f3 = document.getElementById('f3-debug')?.textContent ?? '';
    const panel = document.getElementById('profiler-panel')?.textContent ?? '';
    return { stats, streamer, f3, panel, state: window.mc.state() };
  });
  const f3QueueMatch = /MeshQueue:\s*(\d+)/.exec(prewarm.f3);
  const panelQueueMatch = /网格队列\s*(\d+)/.exec(prewarm.panel);
  const f3Queue = f3QueueMatch ? Number(f3QueueMatch[1]) : -1;
  const panelQueue = panelQueueMatch ? Number(panelQueueMatch[1]) : -1;
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  log(`prewarm streamer=${JSON.stringify(prewarm.streamer)} meshQueue=${prewarm.stats.meshQueue} f3Queue=${f3Queue} panelQueue=${panelQueue}`);
  await page.evaluate(() => window.mc.setF3(false));
  await forceGC();
  const heapBaseline = await page.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : 0);
  const startPos = await page.evaluate(() => window.mc.playerState());
  await page.evaluate(() => {
    const y = window.mc.world.generator.heightAt(0, 0) + 12;
    window.mc.setCamera(0.5, y, 0.5, 0, 0);
    window.mc.setFly(true);
    window.mc.setKey('KeyW', true);
    window.mc.setKey('ControlLeft', true);
  });
  const startTime = Date.now();
  const samples = [];
  let maxLoaded = 0;
  let maxGpuSections = 0;
  let maxWorldChunks = 0;
  let maxPending = 0;
  while (Date.now() - startTime < 30000) {
    await page.waitForTimeout(500);
    const sample = await page.evaluate(() => {
      const streamer = window.mc.streamerStats();
      const mesh = window.mc.meshStats();
      const pos = window.mc.playerState();
      return {
        streamer,
        mesh,
        worldChunks: window.mc.world.stats().chunks,
        pendingQueue: window.mc.stats().renderer.meshQueue,
        pos,
      };
    });
    samples.push({
      t: Date.now() - startTime,
      loadedChunks: sample.streamer.loadedChunks,
      gpuSections: sample.mesh.sections,
      gpuChunks: sample.mesh.chunks,
      worldChunks: sample.worldChunks,
      pendingQueue: sample.pendingQueue,
      loadedTotal: sample.streamer.loadedTotal,
      unloadedTotal: sample.streamer.unloadedTotal,
      x: Number(sample.pos.x.toFixed(2)),
      z: Number(sample.pos.z.toFixed(2)),
    });
    if (sample.streamer.loadedChunks > maxLoaded) maxLoaded = sample.streamer.loadedChunks;
    if (sample.mesh.sections > maxGpuSections) maxGpuSections = sample.mesh.sections;
    if (sample.worldChunks > maxWorldChunks) maxWorldChunks = sample.worldChunks;
    if (sample.pendingQueue > maxPending) maxPending = sample.pendingQueue;
  }
  const endPos = await page.evaluate(() => {
    const pos = window.mc.playerState();
    window.mc.setKey('KeyW', false);
    window.mc.setKey('ControlLeft', false);
    window.mc.setFly(false);
    return pos;
  });
  const flightSeconds = (Date.now() - startTime) / 1000;
  const moved = Math.hypot(endPos.x - startPos.x, endPos.z - startPos.z);
  const ticketRadiusBound = 7 * 7;
  const gpuSectionBound = ticketRadiusBound * 24;
  const settleStart = Date.now();
  let settled = false;
  while (Date.now() - settleStart < 8000) {
    const state = await page.evaluate(() => {
      window.mc.drainMeshQueue();
      const s = window.mc.streamerStats();
      return { loaded: s.loadedChunks, pending: s.pendingQueue, gpuSections: s.gpuSections };
    });
    if (state.loaded >= ticketRadiusBound && state.pending === 0) {
      settled = true;
      break;
    }
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(300);
  await forceGC();
  const final = await page.evaluate(() => ({
    heap: performance.memory ? performance.memory.usedJSHeapSize : 0,
    streamer: window.mc.streamerStats(),
    mesh: window.mc.meshStats(),
    worldChunks: window.mc.world.stats().chunks,
    pendingQueue: window.mc.stats().renderer.meshQueue,
  }));
  const heapGrowthPct = heapBaseline > 0 ? ((final.heap - heapBaseline) / heapBaseline) * 100 : 0;
  await page.screenshot({ path: 'docs/evidence/p2/p2-032-stream.png', type: 'png' });
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const pass =
    prewarm.state === 'Playing' &&
    prewarm.stats.meshQueue === 0 &&
    f3Queue === 0 &&
    panelQueue === 0 &&
    prewarm.streamer.loadedChunks === ticketRadiusBound &&
    prewarm.streamer.gpuSections > 0 &&
    moved >= 900 &&
    flightSeconds >= 29.5 &&
    maxLoaded <= ticketRadiusBound &&
    maxGpuSections <= gpuSectionBound &&
    maxWorldChunks <= ticketRadiusBound &&
    samples.every((s) => s.loadedChunks <= ticketRadiusBound && s.worldChunks === s.loadedChunks && s.gpuChunks <= s.loadedChunks) &&
    settled &&
    final.streamer.loadedChunks === ticketRadiusBound &&
    final.streamer.unloadedTotal > 0 &&
    final.streamer.loadedChunks <= ticketRadiusBound &&
    final.mesh.sections <= gpuSectionBound &&
    final.worldChunks <= ticketRadiusBound &&
    final.pendingQueue === 0 &&
    heapGrowthPct < 30 &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  log(`flight seconds=${flightSeconds.toFixed(1)} moved=${moved.toFixed(1)} speed=${(moved / flightSeconds).toFixed(1)}`);
  log(`prewarmLoaded=${prewarm.streamer.loadedChunks} maxLoaded=${maxLoaded} maxGpuSections=${maxGpuSections} maxWorldChunks=${maxWorldChunks} maxPending=${maxPending}`);
  log(`final loaded=${final.streamer.loadedChunks} gpuSections=${final.mesh.sections} worldChunks=${final.worldChunks} pending=${final.pendingQueue} loadedTotal=${final.streamer.loadedTotal} unloadedTotal=${final.streamer.unloadedTotal}`);
  log(`heapBaseline=${(heapBaseline / 1048576).toFixed(2)}MB heapAfterGC=${(final.heap / 1048576).toFixed(2)}MB growthPct=${heapGrowthPct.toFixed(2)}%`);
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    prewarm: {
      meshQueue: prewarm.stats.meshQueue,
      f3Queue,
      panelQueue,
      streamer: prewarm.streamer,
    },
    flight: {
      seconds: Number(flightSeconds.toFixed(2)),
      moved: Number(moved.toFixed(2)),
      speed: Number((moved / flightSeconds).toFixed(2)),
      maxLoadedChunks: maxLoaded,
      maxGpuSections,
      maxWorldChunks,
      maxPendingQueue: maxPending,
      final: final.streamer,
      finalGpuSections: final.mesh.sections,
      finalWorldChunks: final.worldChunks,
      finalPendingQueue: final.pendingQueue,
    },
    ticketRadiusBound,
    gpuSectionBound,
    heap: {
      baselineBytes: heapBaseline,
      afterGCBytes: final.heap,
      growthPct: Number(heapGrowthPct.toFixed(2)),
      method: 'CDP HeapProfiler.collectGarbage',
    },
    samples,
    screenshot: 'docs/evidence/p2/p2-032-stream.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-032-stream.json', JSON.stringify(report, null, 2));
  log(pass ? 'STREAM PASS' : 'STREAM FAIL');
  if (!pass) exitCode = 1;
  await page.close();
} catch (error) {
  log(`STREAM ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-032-stream.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
