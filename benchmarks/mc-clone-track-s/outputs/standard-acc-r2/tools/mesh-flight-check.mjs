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
function log(message) {
  lines.push(message);
  console.log(message);
}

const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&ui=profiler&seed=12345`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.evaluate(() => new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(resolvePromise))));
  await page.waitForTimeout(350);
  const initial = await page.evaluate(() => ({
    stats: window.mc.stats().renderer,
    prewarm: window.mc.prewarm,
    panelText: document.getElementById('profiler-panel')?.textContent ?? '',
  }));
  const prewarmQueue = initial.stats.meshQueue;
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  log(`prewarm=${JSON.stringify(initial.prewarm)} prewarmQueue=${prewarmQueue} lastMeshMs=${initial.stats.lastMeshMs.toFixed(3)}`);
  log(`profilerPanel="${initial.panelText.replace(/\s+/g, ' ')}"`);
  const hudOk = /网格队列\s*\d+/.test(initial.panelText) && /网格耗时\s*[\d.]+ms/.test(initial.panelText);
  await page.evaluate(() => window.mc.setF3(true));
  await page.waitForTimeout(120);
  const f3Text = await page.evaluate(() => document.getElementById('f3-debug')?.textContent ?? '');
  const f3Ok = /MeshQueue:\s*\d+\s+LastMesh:\s*[\d.]+ms/.test(f3Text);
  log(`f3="${f3Text.replace(/\n/g, ' | ')}"`);
  await page.evaluate(() => window.mc.setF3(false));

  // A1/A2: mark dirty -> per-frame budget drains queue monotonically by at most 1 section/frame
  const drain = await page.evaluate(async () => {
    const before = window.mc.stats().renderer.meshQueue;
    window.mc.markChunkDirty(0, 0);
    const startQueue = window.mc.stats().renderer.meshQueue;
    const samples = [startQueue];
    const meshTimes = [];
    let frames = 0;
    await new Promise((resolvePromise) => {
      const step = () => {
        frames++;
        const stats = window.mc.stats().renderer;
        meshTimes.push(stats.lastMeshMs);
        samples.push(stats.meshQueue);
        if (stats.meshQueue === 0 || frames > 200) {
          resolvePromise();
          return;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    return { before, startQueue, samples, meshTimes, frames };
  });
  let monotone = true;
  let maxDecrement = 0;
  for (let i = 1; i < drain.samples.length; i++) {
    const delta = drain.samples[i - 1] - drain.samples[i];
    if (delta < 0) monotone = false;
    if (delta > maxDecrement) maxDecrement = delta;
  }
  const drainMaxMeshMs = Math.max(...drain.meshTimes);
  log(`drain samples=${JSON.stringify(drain.samples)} maxDecrement=${maxDecrement} monotone=${monotone} maxMeshMs=${drainMaxMeshMs.toFixed(3)} frames=${drain.frames}`);

  // Cancel / no dangling keys
  const cancel = await page.evaluate(() => {
    window.mc.streamChunk(6, 6);
    const queuedBefore = window.mc.pendingQueue().filter((k) => k.startsWith('6,6,')).length;
    const loadedBefore = window.mc.loadedSectionKeys().filter((k) => k.startsWith('6,6,')).length;
    window.mc.removeChunk(6, 6);
    const queuedAfter = window.mc.pendingQueue().filter((k) => k.startsWith('6,6,')).length;
    const loadedAfter = window.mc.loadedSectionKeys().filter((k) => k.startsWith('6,6,')).length;
    return { queuedBefore, loadedBefore, queuedAfter, loadedAfter };
  });
  log(`cancel=${JSON.stringify(cancel)}`);

  // A3: 30s real flight + 2400 world ticks accelerated equivalent 2 minutes
  await page.evaluate(() => window.mc.drainMeshQueue());
  await page.evaluate(() => {
    window.mc.setFly(true);
    window.mc.setKey('KeyW', true);
  });
  const startTime = Date.now();
  const startPos = await page.evaluate(() => window.mc.playerState());
  const flightSamples = [];
  let ticks = 0;
  let maxQueue = 0;
  let maxLastMeshMs = 0;
  let totalLastMeshMs = 0;
  let sampleCount = 0;
  while (Date.now() - startTime < 30000) {
    await page.waitForTimeout(500);
    const sample = await page.evaluate(() => {
      for (let i = 0; i < 40; i++) window.mc.world.tick();
      const stats = window.mc.stats().renderer;
      return {
        queue: stats.meshQueue,
        lastMeshMs: stats.lastMeshMs,
        pos: window.mc.playerState(),
        loadedChunks: window.mc.loadedSectionKeys().length,
      };
    });
    ticks += 40;
    sampleCount++;
    if (sample.queue > maxQueue) maxQueue = sample.queue;
    if (sample.lastMeshMs > maxLastMeshMs) maxLastMeshMs = sample.lastMeshMs;
    totalLastMeshMs += sample.lastMeshMs;
    flightSamples.push({ t: Date.now() - startTime, queue: sample.queue, lastMeshMs: Number(sample.lastMeshMs.toFixed(3)), x: Number(sample.pos.x.toFixed(2)), z: Number(sample.pos.z.toFixed(2)), sections: sample.loadedChunks });
  }
  const endPos = await page.evaluate(() => window.mc.playerState());
  await page.evaluate(() => {
    window.mc.setKey('KeyW', false);
    window.mc.setFly(false);
  });
  const drained = await page.evaluate(() => window.mc.drainMeshQueue());
  await page.waitForTimeout(150);
  const final = await page.evaluate(() => {
    const stats = window.mc.stats().renderer;
    return { queue: stats.meshQueue, loadedSections: window.mc.loadedSectionKeys().length, stats };
  });
  const movedDistance = Math.hypot(endPos.x - startPos.x, endPos.z - startPos.z);
  const flightSeconds = (Date.now() - startTime) / 1000;
  await page.screenshot({ path: 'docs/evidence/p2/p2-024-flight.png', type: 'png' });
  log(`flight seconds=${flightSeconds.toFixed(1)} moved=${movedDistance.toFixed(1)} ticks=${ticks} samples=${sampleCount}`);
  log(`flight maxQueue=${maxQueue} maxLastMeshMs=${maxLastMeshMs.toFixed(3)} avgLastMeshMs=${(totalLastMeshMs / Math.max(1, sampleCount)).toFixed(3)} endQueue=${final.queue} loadedSections=${final.loadedSections}`);

  // clearChunks no residue
  const cleared = await page.evaluate(() => {
    window.mc.clearChunks();
    return {
      pending: window.mc.pendingQueue().length,
      loaded: window.mc.loadedSectionKeys().length,
      meshQueue: window.mc.stats().renderer.meshQueue,
    };
  });
  log(`clear=${JSON.stringify(cleared)}`);
  const clearOk = cleared.pending === 0 && cleared.loaded === 0 && cleared.meshQueue === 0;
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const pass =
    prewarmQueue === 0 &&
    hudOk &&
    f3Ok &&
    monotone &&
    maxDecrement <= 1 &&
    drain.samples[drain.samples.length - 1] === 0 &&
    drainMaxMeshMs <= 4 &&
    cancel.queuedBefore > 0 &&
    cancel.queuedAfter === 0 &&
    cancel.loadedAfter === 0 &&
    flightSeconds >= 29.5 &&
    ticks >= 2400 &&
    movedDistance > 250 &&
    maxQueue <= 128 &&
    maxLastMeshMs <= 4 &&
    final.queue === 0 &&
    clearOk &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    prewarm: initial.prewarm,
    prewarmQueue,
    hudOk,
    f3Ok,
    drain: {
      samples: drain.samples,
      monotone,
      maxDecrement,
      maxLastMeshMs: drainMaxMeshMs,
      budgetSectionsPerFrame: 1,
    },
    cancel,
    clear: cleared,
    flight: {
      seconds: Number(flightSeconds.toFixed(2)),
      ticks,
      movedDistance: Number(movedDistance.toFixed(2)),
      maxQueue,
      maxLastMeshMs: Number(maxLastMeshMs.toFixed(4)),
      avgLastMeshMs: Number((totalLastMeshMs / Math.max(1, sampleCount)).toFixed(4)),
      finalQueue: final.queue,
      samples: flightSamples,
    },
    screenshot: 'docs/evidence/p2/p2-024-flight.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-024-flight.json', JSON.stringify(report, null, 2));
  log(pass ? 'FLIGHT PASS' : 'FLIGHT FAIL');
  if (!pass) exitCode = 1;
  await page.close();
} catch (error) {
  log(`FLIGHT ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-024-flight.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
