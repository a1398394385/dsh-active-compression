#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const evidenceDir = "docs/evidence/p2";
mkdirSync(evidenceDir, { recursive: true });
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
const cdp = await page.context().newCDPSession(page);
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

async function forceGcHeap() {
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  await page.waitForTimeout(250);
  return page.evaluate(() => {
    const mem = performance.memory;
    return typeof mem?.usedJSHeapSize === "number" ? mem.usedJSHeapSize : null;
  });
}

async function waitReady() {
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && s.sections > 20 && api.renderer.stats.frames > 20;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(500);
}

try {
  await page.goto(`${baseUrl}/?ui=profiler&rd=8&time=day`, { waitUntil: "load" });
  await waitReady();
  const warm = await page.evaluate(() => {
    const panel = document.getElementById("profiler-panel")?.textContent ?? "";
    const s = window.mc.streamingStats();
    return {
      panel,
      meshQueue: s.meshQueue,
      loadedChunks: s.loadedChunks,
      sections: s.sections,
      buffers: window.mc.renderer.stats.buffers,
      stats: { ...window.mc.renderer.stats },
    };
  });
  const match = /网格队列\s+(\d+)/.exec(warm.panel);
  const panelQueue = match ? Number(match[1]) : null;
  if (panelQueue === null) fail("profiler 面板缺少网格队列字段");
  if (panelQueue !== warm.meshQueue) fail(`面板队列 ${panelQueue} ≠ 真实 meshQueue ${warm.meshQueue}`);
  if (warm.meshQueue !== 0) fail(`预热后 meshQueue=${warm.meshQueue} 未归零`);
  if (warm.loadedChunks > 25) fail(`预热 loadedChunks=${warm.loadedChunks} > 25`);
  const heapWarm = await forceGcHeap();

  const start = await page.evaluate(() => ({ pos: { ...window.mc.streamingStats().position }, time: performance.now() }));
  await page.keyboard.down("Control");
  await page.keyboard.down("w");
  const nodeStart = Date.now();
  let samples = 0;
  let maxLoaded = warm.loadedChunks;
  let maxSections = warm.sections;
  let maxBuffers = warm.buffers;
  let maxQueue = 0;
  let allFinite = true;
  let info = null;
  const trace = [];
  while (Date.now() - nodeStart < 30200) {
    await page.waitForTimeout(500);
    info = await page.evaluate(() => ({
      streaming: window.mc.streamingStats(),
      stats: { ...window.mc.renderer.stats },
    }));
    samples++;
    const s = info.streaming;
    maxLoaded = Math.max(maxLoaded, s.loadedChunks);
    maxSections = Math.max(maxSections, s.sections);
    maxBuffers = Math.max(maxBuffers, info.stats.buffers);
    maxQueue = Math.max(maxQueue, s.meshQueue);
    if (!Number.isFinite(s.position.x) || !Number.isFinite(s.position.y) || !Number.isFinite(s.position.z)) {
      allFinite = false;
    }
    if (samples % 6 === 0) {
      trace.push({ t: samples * 0.5, loaded: s.loadedChunks, sections: s.sections, buffers: info.stats.buffers, queue: s.meshQueue });
    }
  }
  await page.keyboard.up("w");
  await page.keyboard.up("Control");
  await page.waitForTimeout(400);
  const end = await page.evaluate(() => ({
    streaming: window.mc.streamingStats(),
    stats: { ...window.mc.renderer.stats },
    panel: document.getElementById("profiler-panel")?.textContent ?? "",
  }));
  const heapEnd = await forceGcHeap();
  const displacement = Math.hypot(end.streaming.position.x - start.pos.x, end.streaming.position.z - start.pos.z);
  const heapGrowthPct = heapWarm && heapEnd !== null ? ((heapEnd - heapWarm) / heapWarm) * 100 : null;
  const endPanelMatch = /网格队列\s+(\d+)/.exec(end.panel);
  const endPanelQueue = endPanelMatch ? Number(endPanelMatch[1]) : null;

  await page.screenshot({ path: `${evidenceDir}/P2-032-stream.png` });

  const f3Page = await browser.newPage();
  await f3Page.goto(`${baseUrl}/?ui=f3&rd=8&time=day`, { waitUntil: "load" });
  await f3Page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && s.sections > 20;
    },
    { timeout: 30000 },
  );
  const f3Check = await f3Page.evaluate(() => {
    const text = document.getElementById("f3-overlay")?.textContent ?? "";
    const match = /MeshQueue:\s*(\d+)/.exec(text);
    return {
      text,
      f3Queue: match ? Number(match[1]) : null,
      meshQueue: window.mc.streamingStats().meshQueue,
    };
  });
  await f3Page.close();
  if (f3Check.f3Queue === null || f3Check.f3Queue !== f3Check.meshQueue) {
    fail(`F3 队列 ${f3Check.f3Queue} ≠ 真实 meshQueue ${f3Check.meshQueue}`);
  }
  if (endPanelQueue !== end.streaming.meshQueue) {
    fail(`结束面板队列 ${endPanelQueue} ≠ 真实 meshQueue ${end.streaming.meshQueue}`);
  }
  if (!allFinite) fail("飞行坐标出现非有限值");
  if (displacement < 720) fail(`30s 冲刺飞行位移 ${displacement.toFixed(1)} < 720`);
  if (maxLoaded > 25) fail(`loadedChunks 最大值 ${maxLoaded} > 25`);
  if (end.streaming.loadedChunks > 25) fail(`结束 loadedChunks=${end.streaming.loadedChunks} > 25`);
  if (maxSections > 50) fail(`sections 最大值 ${maxSections} > 50`);
  if (maxBuffers > 60) fail(`renderer buffers 最大值 ${maxBuffers} 超过上界 60`);
  if (end.stats.buffers > warm.buffers + 6) fail(`renderer buffers 结束 ${end.stats.buffers} 较热身 ${warm.buffers} 增长异常`);
  if (end.streaming.unloads <= 0) fail("飞行期间未发生 chunk 卸载");
  if (end.streaming.worldRemoved !== end.streaming.unloads) fail("world.removeChunk 未与卸载同步");
  if (end.streaming.rendererRemoved !== end.streaming.unloads) fail("renderer.removeChunk 未与卸载同步");
  if (heapGrowthPct !== null && heapGrowthPct >= 30) fail(`强制 GC 后堆内存增幅 ${heapGrowthPct.toFixed(1)}% ≥ 30%`);
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  if (end.stats.errors !== 0) fail(`renderer errors=${end.stats.errors}`);

  const result = {
    renderEnv,
    renderer,
    glVersion,
    durationSec: Number(((Date.now() - nodeStart) / 1000).toFixed(2)),
    samples,
    displacement: Number(displacement.toFixed(2)),
    warm: {
      loadedChunks: warm.loadedChunks,
      sections: warm.sections,
      buffers: warm.buffers,
      meshQueue: warm.meshQueue,
      panelQueue,
    },
    flight: {
      maxLoaded,
      maxSections,
      maxBuffers,
      maxQueue,
      endLoaded: end.streaming.loadedChunks,
      endSections: end.streaming.sections,
      endBuffers: end.stats.buffers,
      unloads: end.streaming.unloads,
      worldRemoved: end.streaming.worldRemoved,
      rendererRemoved: end.streaming.rendererRemoved,
      endPanelQueue,
      endMeshQueue: end.streaming.meshQueue,
      trace,
    },
    heap: { warm: heapWarm, end: heapEnd, growthPct: heapGrowthPct === null ? null : Number(heapGrowthPct.toFixed(2)) },
    f3QueueMatch: f3Check.f3Queue === f3Check.meshQueue,
    pass: !failed,
  };
  writeFileSync(`${evidenceDir}/P2-032-stream.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ ...result, f3Check }));
  console.log(
    `STREAM CHECK ${result.pass ? "PASS" : "FAIL"} displacement=${result.displacement} maxLoaded=${maxLoaded} endBuffers=${end.stats.buffers} unloads=${end.streaming.unloads} heapGrowth=${result.heap.growthPct}%`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
