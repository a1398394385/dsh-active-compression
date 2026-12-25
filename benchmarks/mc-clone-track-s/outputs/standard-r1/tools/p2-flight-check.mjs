#!/usr/bin/env node
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const durationSec = Number(argValue("--seconds", "30"));
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

try {
  await page.goto(`${baseUrl}/?flight=1&ui=f3`, { waitUntil: "load" });
  await page.waitForFunction(() => Boolean(window.mc && window.mc.streamingStats), { timeout: 15000 });
  await page.waitForTimeout(1200);
  const initial = await page.evaluate(() => {
    const s = window.mc.streamingStats();
    return {
      stats: s,
      renderer: { ...window.mc.renderer.stats },
      f3: document.getElementById("f3-overlay")?.textContent ?? "",
      time: performance.now(),
    };
  });
  await page.evaluate(() => window.mc.startFlight());
  const reset = await page.evaluate(() => ({
    time: performance.now(),
    stats: window.mc.streamingStats(),
    renderer: { ...window.mc.renderer.stats },
  }));
  const startTime = reset.time;
  const nodeStart = Date.now();
  const startPos = { ...reset.stats.position };
  let maxQueue = 0;
  let maxLastMeshMs = 0;
  let maxMeshMsSeen = 0;
  let maxLoadedChunks = 0;
  let maxSections = 0;
  let maxPending = 0;
  let maxFrameMs = 0;
  let maxP95Ms = 0;
  let allFinite = true;
  let samples = 0;
  const queueTrace = [];
  let lastSample = initial;
  while (Date.now() - nodeStart < durationSec * 1000) {
    await page.waitForTimeout(500);
    const sample = await page.evaluate(() => ({
      time: performance.now(),
      stats: window.mc.streamingStats(),
      renderer: { ...window.mc.renderer.stats },
      f3: document.getElementById("f3-overlay")?.textContent ?? "",
    }));
    lastSample = sample;
    samples++;
    const s = sample.stats;
    const r = sample.renderer;
    if (s.meshQueue > maxQueue) maxQueue = s.meshQueue;
    if (s.lastMeshMs > maxLastMeshMs) maxLastMeshMs = s.lastMeshMs;
    if (s.maxMeshMsSeen > maxMeshMsSeen) maxMeshMsSeen = s.maxMeshMsSeen;
    if (s.loadedChunks > maxLoadedChunks) maxLoadedChunks = s.loadedChunks;
    if (s.sections > maxSections) maxSections = s.sections;
    if (s.pendingChunkGen > maxPending) maxPending = s.pendingChunkGen;
    if (r.frameMs > maxFrameMs) maxFrameMs = r.frameMs;
    if (r.p95Ms > maxP95Ms) maxP95Ms = r.p95Ms;
    if (!Number.isFinite(s.position.x) || !Number.isFinite(s.position.y) || !Number.isFinite(s.position.z)) {
      allFinite = false;
    }
    queueTrace.push({ t: Math.round(sample.time - startTime), queue: s.meshQueue, meshMs: Number(s.lastMeshMs.toFixed(2)), chunks: s.loadedChunks });
  }
  const end = lastSample;
  const elapsedSec = (end.time - startTime) / 1000;
  const dx = end.stats.position.x - startPos.x;
  const dz = end.stats.position.z - startPos.z;
  const displacement = Math.hypot(dx, dz);
  const f3 = end.f3;
  const f3HasQueue = /MeshQueue:\s*\d+/.test(f3) && /LastMesh:\s*[0-9.]+ms/.test(f3);
  console.log(
    JSON.stringify({
      renderEnv,
      renderer,
      glVersion,
      durationSec: Number(elapsedSec.toFixed(2)),
      samples,
      displacement: Number(displacement.toFixed(2)),
      startPos,
      endPos: end.stats.position,
      maxQueue,
      maxLastMeshMs: Number(maxLastMeshMs.toFixed(3)),
      maxMeshMsSeen: Number(maxMeshMsSeen.toFixed(3)),
      maxLoadedChunks,
      maxSections,
      maxPendingChunkGen: maxPending,
      maxFrameMs: Number(maxFrameMs.toFixed(2)),
      maxP95Ms: Number(maxP95Ms.toFixed(2)),
      allFinite,
      f3HasQueue,
      f3,
      errors: end.renderer.errors,
      tailTrace: queueTrace.slice(-8),
    }),
  );
  if (!allFinite) fail("飞行坐标出现非有限值");
  if (displacement < 300) fail(`飞行位移 ${displacement.toFixed(1)} < 300`);
  if (maxQueue > 60) fail(`网格队列最大 ${maxQueue} 超过上界 60`);
  if (maxLoadedChunks > 25) fail(`已加载区块数 ${maxLoadedChunks} 超过窗口上限 25`);
  if (maxSections > 50) fail(`已上传 section 数 ${maxSections} 超过上限 50`);
  if (maxPending > 25) fail(`待生成区块队列 ${maxPending} 超过上界 25`);
  if (!f3HasQueue) fail("F3 浮层缺少 MeshQueue/LastMesh 统计");
  if (renderEnv === "gpu" && Math.max(maxLastMeshMs, maxMeshMsSeen) > 4.0) {
    fail(`GPU 下 meshMs 最大 ${Math.max(maxLastMeshMs, maxMeshMsSeen).toFixed(2)} > 4ms`);
  }
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  if (end.renderer.errors !== 0) fail(`renderer.stats.errors=${end.renderer.errors}`);
  console.log(
    `FLIGHT CHECK ${failed ? "FAIL" : "PASS"} renderEnv=${renderEnv} renderer=${renderer} duration=${elapsedSec.toFixed(1)}s displacement=${displacement.toFixed(1)} maxQueue=${maxQueue} maxMeshMs=${Math.max(maxLastMeshMs, maxMeshMsSeen).toFixed(2)}ms`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
