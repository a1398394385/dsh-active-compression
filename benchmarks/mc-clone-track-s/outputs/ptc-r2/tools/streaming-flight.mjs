#!/usr/bin/env node
// P2-032 流式加载浏览器验证：冲刺飞行 30 秒、队列 HUD 一致性、区块/GPU 资源有界与 GC 后堆增幅。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
mkdirSync('docs/evidence/p2', { recursive: true });
const { browser, page, context, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
await page.goto(baseUrl + '?terrain=1&view=3&radius=2&seed=42&time=6000', { waitUntil: 'load', timeout: 30000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 45000 });
await page.waitForTimeout(250);
const client = await context.newCDPSession(page);
await client.send('HeapProfiler.enable');
async function gcHeap() {
  await client.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(120);
  await client.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(120);
  return page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
}
const parseHudQueue = (text) => { const m = /Queue:\s*(-?\d+)/.exec(text); return m ? Number(m[1]) : null; };
const readState = () => page.evaluate(() => {
  const stats = window.mc.stats();
  const hud = document.getElementById('hud')?.textContent ?? '';
  const ticket = window.mc.tickets.getTicket('player');
  return {
    controller: { x: window.mc.controller.x, y: window.mc.controller.y, z: window.mc.controller.z },
    stats: { meshQueue: stats.meshQueue, gpuSections: stats.gpuSections, buffers: stats.buffers, drawCalls: stats.drawCalls, quads: stats.quads, errors: stats.errors, lastMeshMs: stats.lastMeshMs },
    chunks: window.mc.chunks(), streamer: { ...window.mc.streamer.stats }, ticket: ticket ? { x: ticket.x, z: ticket.z, level: ticket.level, kind: ticket.kind } : null,
    hud, playerTicket: ticket ? { x: ticket.x, z: ticket.z } : null,
  };
});
const initialRaw = await page.evaluate(() => ({
  state: window.mc.state(), ready: window.mc.ready,
  history: [...window.mc.warmupQueueHistory].map((value) => value),
}));
const initial = await readState();
const warmupMonotonic = initialRaw.history.every((value, index) => index === 0 || value <= initialRaw.history[index - 1]);
const initialHudQueue = parseHudQueue(initial.hud);
console.log(`initial queue=${initial.stats.meshQueue} hud=${initialHudQueue} gpu=${initial.stats.gpuSections} buffers=${initial.stats.buffers} chunks=${initial.chunks} history=${initialRaw.history[0]}->${initialRaw.history[initialRaw.history.length - 1]}`);
await page.click('#game', { position: { x: 640, y: 360 } });
await page.waitForTimeout(120);
const heapBefore = await gcHeap();
const start = await readState();
await page.keyboard.down('ControlLeft');
await page.keyboard.down('KeyW');
const samples = [];
for (let i = 0; i < 61; i++) {
  await page.waitForTimeout(500);
  const state = await readState();
  const hudQueue = parseHudQueue(state.hud);
  samples.push({
    t: (i + 1) * 500,
    controllerX: +state.controller.x.toFixed(2), controllerZ: +state.controller.z.toFixed(2),
    queue: state.stats.meshQueue, hudQueue, gpuSections: state.stats.gpuSections, buffers: state.stats.buffers,
    loadedChunks: state.chunks, streamerLoaded: state.streamer.loadedChunks, required: state.streamer.requiredChunks, queuedLoads: state.streamer.queuedLoads,
    worldRemoveCalls: state.streamer.worldRemoveCalls, rendererRemoveCalls: state.streamer.rendererRemoveCalls,
    ticketX: state.ticket ? +state.ticket.x.toFixed(2) : null, hudMatches: hudQueue === state.stats.meshQueue,
  });
}
await page.keyboard.up('KeyW');
await page.keyboard.up('ControlLeft');
await page.waitForFunction(() => window.mc.scheduler.stats.meshQueue === 0 && window.mc.streamer.stats.queuedLoads === 0, null, { timeout: 20000 });
await page.waitForTimeout(250);
const final = await readState();
const finalHudQueue = parseHudQueue(final.hud);
const heapAfter = await gcHeap();
await page.screenshot({ path: 'docs/evidence/p2/p2-032-streaming.png', type: 'png' });
await browser.close();
const displacement = Math.hypot(final.controller.x - start.controller.x, final.controller.z - start.controller.z);
const maxLoaded = Math.max(...samples.map((s) => s.loadedChunks), final.chunks);
const maxGpu = Math.max(...samples.map((s) => s.gpuSections), final.stats.gpuSections);
const maxBuffers = Math.max(...samples.map((s) => s.buffers), final.stats.buffers);
const maxQueueDuringFlight = Math.max(...samples.map((s) => s.queue));
const hudAlwaysMatches = samples.every((s) => s.hudMatches) && initialHudQueue === initial.stats.meshQueue && finalHudQueue === final.stats.meshQueue;
const ticketTracksPlayer = samples.every((s) => s.ticketX !== null && Math.abs(s.ticketX - s.controllerX) < 0.1);
const unloadPaired = samples.every((s) => s.worldRemoveCalls === s.rendererRemoveCalls) && final.streamer.worldRemoveCalls === final.streamer.rendererRemoveCalls && final.streamer.worldRemoveCalls > 0;
const capacity = { maxLoadedChunks: 25, maxGpuSections: 25 * 24, maxBuffers: 25 * 24 * 2 + 120, maxMeshQueue: 100 };
const bounded = maxLoaded <= capacity.maxLoadedChunks && final.chunks <= capacity.maxLoadedChunks && maxGpu <= capacity.maxGpuSections && maxBuffers <= capacity.maxBuffers && maxQueueDuringFlight <= capacity.maxMeshQueue;
const staticWarmupOk = initial.stats.meshQueue === 0 && initialHudQueue === 0 && warmupMonotonic && initial.chunks === 25 && initial.stats.gpuSections > 0;
const finalQueueOk = final.stats.meshQueue === 0 && finalHudQueue === 0 && final.streamer.queuedLoads === 0;
const heapGrowthPct = heapBefore > 0 ? (heapAfter - heapBefore) / heapBefore * 100 : 0;
const heapOk = heapBefore <= 0 || heapGrowthPct < 30;
const geometryOk = displacement >= 1080 && samples.length === 61;
const noErrors = pageErrors.length === 0 && consoleErrors.length === 0 && final.stats.errors === 0;
const pass = staticWarmupOk && finalQueueOk && bounded && hudAlwaysMatches && ticketTracksPlayer && unloadPaired && geometryOk && heapOk && noErrors;
const report = {
  generatedBy: 'tools/streaming-flight.mjs', renderEnv, renderer, glVersion,
  staticWarmup: { initialQueue: initial.stats.meshQueue, initialHudQueue, historyStart: initialRaw.history[0] ?? null, historyEnd: initialRaw.history[initialRaw.history.length - 1] ?? null, monotonic: warmupMonotonic, loadedChunks: initial.chunks, gpuSections: initial.stats.gpuSections, buffers: initial.stats.buffers, pass: staticWarmupOk },
  capacity, sprintFlight: { durationMs: 30500, displacement: +displacement.toFixed(2), requiredChunks: final.streamer.requiredChunks, maxLoadedChunks: maxLoaded, maxGpuSections: maxGpu, maxBuffers, maxQueueDuringFlight, worldRemoveCalls: final.streamer.worldRemoveCalls, rendererRemoveCalls: final.streamer.rendererRemoveCalls, ticketTracksPlayer, unloadPaired, bounded, geometryOk, hudAlwaysMatches },
  final: { controller: final.controller, stats: final.stats, chunks: final.chunks, streamer: final.streamer, hudQueue: finalHudQueue, pass: finalQueueOk },
  heap: { gcForced: true, beforeBytes: heapBefore, afterBytes: heapAfter, growthPct: +heapGrowthPct.toFixed(2), thresholdPct: 30, pass: heapOk },
  samples, ticketCheck: { initial: start.ticket, final: final.ticket },
  screenshot: 'docs/evidence/p2/p2-032-streaming.png', pageErrors, consoleErrors, pass,
};
writeFileSync(join('docs/perf', 'P2-032-streaming.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ staticWarmup: report.staticWarmup, sprintFlight: report.sprintFlight, final: report.final, heap: report.heap, pass }));
if (!pass) { console.error('STREAMING E2E FAIL'); process.exit(1); }
console.log('STREAMING E2E PASS');