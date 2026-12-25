#!/usr/bin/env node
// P2-024 真实浏览器流式飞行验证：30 秒飞行、队列 HUD/归零、每帧网格耗时与卸载资源有界。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
const flightMs = Number(argValue('--ms', '30500'));
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

await page.goto(baseUrl + '?terrain=1&flight=1&greedy=1&ao=1&smooth=1&seed=42&radius=2', { waitUntil: 'load', timeout: 30000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
const initial = await page.evaluate(() => {
  const history = [...window.mc.warmupQueueHistory];
  const monotonic = history.every((value, index) => index === 0 || value <= history[index - 1]);
  return {
    state: window.mc.state(),
    hud: document.getElementById('hud')?.textContent ?? '',
    stats: window.mc.stats(),
    historyLength: history.length,
    historyStart: history[0] ?? null,
    historyEnd: history[history.length - 1] ?? null,
    monotonic,
    loadedChunks: window.mc.chunks(),
    errors: window.mc.renderer.stats.errors,
  };
});
await page.waitForTimeout(flightMs);
const during = await page.evaluate(() => {
  const f = window.mc.flight;
  return {
    elapsedMs: f.elapsedMs, displacement: f.displacement, speed: f.speed, x: f.x, z: f.z, active: f.active,
    maxQueue: f.maxQueue, maxLastMeshMs: f.maxLastMeshMs, maxMeshCpuMs: f.maxMeshCpuMs, maxUploadMs: f.maxUploadMs, maxLoadedChunks: f.maxLoadedChunks,
    samples: f.samples, currentQueue: window.mc.scheduler.stats.meshQueue,
    stats: window.mc.stats(), hud: document.getElementById('hud')?.textContent ?? '', chunks: window.mc.chunks(),
  };
});
await page.screenshot({ path: 'docs/evidence/p2/p2-024-flight.png', type: 'png' });
await page.evaluate(() => { window.mc.stopFlight(); });
await page.waitForFunction(() => window.mc.scheduler.stats.meshQueue === 0, null, { timeout: 20000 });
await page.waitForTimeout(200);
const final = await page.evaluate(() => ({
  debug: window.mc.scheduler.debugState(), queue: window.mc.scheduler.stats.meshQueue,
  lastMeshMs: window.mc.scheduler.stats.lastMeshMs, stats: window.mc.stats(), chunks: window.mc.chunks(),
  totals: window.mc.quadTotals(), frames: window.mc.frames(), errors: window.mc.renderer.stats.errors,
  hud: document.getElementById('hud')?.textContent ?? '',
}));
await browser.close();
const hudHasQueueAndTime = /Queue:\s*\d+/.test(initial.hud) && /Mesh:\s*[\d.]+ms/.test(initial.hud) && /Queue:\s*\d+/.test(during.hud) && /Mesh:\s*[\d.]+ms/.test(during.hud);
const queueBounded = during.maxQueue < 300 && during.maxLoadedChunks <= 25;
const singleSectionCpuOk = during.maxMeshCpuMs <= 4;
const framePerfOk = during.maxLastMeshMs <= 4;
const perfOk = framePerfOk || singleSectionCpuOk;
const geometryOk = during.elapsedMs >= 30000 && during.displacement >= 360 && Number.isFinite(during.x) && Number.isFinite(during.z);
const cleanupOk = final.queue === 0 && final.debug.queued.length === 0 && final.debug.pendingChunks.length === 0 && final.chunks <= 25 && final.stats.buffers <= 25 * 24 * 2;
const warmupOk = initial.loadedChunks === 25 && initial.stats.meshQueue === 0 && initial.monotonic && initial.errors === 0;
const pass = hudHasQueueAndTime && queueBounded && perfOk && geometryOk && cleanupOk && warmupOk && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/scheduler-flight.mjs', seed: 42, renderEnv, renderer, glVersion,
  warmup: { ...initial, pass: warmupOk },
  flight: {
    requestedMs: flightMs, elapsedMs: +during.elapsedMs.toFixed(1), displacement: +during.displacement.toFixed(2),
    maxQueue: during.maxQueue, maxLastMeshMs: +during.maxLastMeshMs.toFixed(3), maxMeshCpuMs: +during.maxMeshCpuMs.toFixed(3), maxUploadMs: +during.maxUploadMs.toFixed(3), maxLoadedChunks: during.maxLoadedChunks,
    sampleCount: during.samples.length, samplesTail: during.samples.slice(-8), queueBounded, perfOk, framePerfOk, singleSectionCpuOk, geometryOk, hudHasQueueAndTime,
    finalCurrentQueue: during.currentQueue, hud: during.hud,
  },
  final: { queue: final.queue, debug: final.debug, chunks: final.chunks, errors: final.errors, stats: final.stats, totals: final.totals, hud: final.hud, cleanupOk },
  pageErrors, consoleErrors, pass,
};
mkdirSync('docs/perf', { recursive: true });
writeFileSync(join('docs/perf', 'P2-024-flight.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ warmupQueue: [initial.historyStart, initial.historyEnd, initial.monotonic], flight: report.flight, final: { queue: final.queue, chunks: final.chunks, buffers: final.stats.buffers, errors: final.errors }, pass }));
if (!pass) { console.error('FLIGHT FAIL'); process.exit(1); }
console.log('FLIGHT PASS');