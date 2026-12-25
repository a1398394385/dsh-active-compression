#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const evidenceDir = "docs/evidence/p2";
mkdirSync(evidenceDir, { recursive: true });
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

try {
  const navStart = Date.now();
  await page.goto(`${baseUrl}/?rd=8&ui=f3&time=day`, { waitUntil: "load" });
  await page.waitForFunction(
    () => {
      const api = window.mc;
      return Boolean(api && api.state() === "Playing" && api.streamingStats().meshQueue === 0 && api.renderer.stats.frames > 5);
    },
    { timeout: 15000 },
  );
  const bootWallMs = Date.now() - navStart;
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const api = window.mc;
    const s = api.streamingStats();
    return {
      bootMs: api.bootMs(),
      fps: api.renderer.stats.fps,
      p95Ms: api.renderer.stats.p95Ms,
      frameMs: api.renderer.stats.frameMs,
      drawCalls: api.renderer.stats.drawCalls,
      quads: api.renderer.stats.quads,
      errors: api.renderer.stats.errors,
      glError: api.renderer.check("perf"),
      renderDistance: api.rendererOptions().renderDistance,
      loadedChunks: s.loadedChunks,
      sections: s.sections,
      meshQueue: s.meshQueue,
      canvasWidth: api.renderer.canvas.width,
      canvasHeight: api.renderer.canvas.height,
    };
  });
  await page.screenshot({ path: `${evidenceDir}/P2-033-browser.png` });
  if (info.canvasWidth < 1280 || info.canvasHeight < 720) fail(`canvas 分辨率不足 ${info.canvasWidth}x${info.canvasHeight}`);
  if (info.renderDistance !== 8) fail(`视距非 8: ${info.renderDistance}`);
  if (info.drawCalls <= 0 || info.quads <= 0) fail("未产生绘制");
  if (info.glError !== 0 || info.errors !== 0) fail(`GL 错误 gl=${info.glError} renderer=${info.errors}`);
  if (renderEnv === "gpu") {
    if (info.fps < 60) fail(`GPU fps ${info.fps} < 60`);
    if (info.p95Ms > 16.7) fail(`GPU p95 ${info.p95Ms} > 16.7ms`);
    if (info.bootMs >= 3000) fail(`bootMs ${info.bootMs.toFixed(1)} ≥ 3000ms`);
  } else {
    if (info.frameMs > 500) fail(`software 单帧 ${info.frameMs}ms > 500ms`);
    if (info.bootMs >= 5000) fail(`software bootMs ${info.bootMs.toFixed(1)} ≥ 5000ms`);
  }
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  const result = {
    renderEnv,
    renderer,
    glVersion,
    viewport: "1280x720",
    renderDistance: info.renderDistance,
    bootMs: Number(info.bootMs.toFixed(2)),
    bootWallMs,
    fps: info.fps,
    p95Ms: Number(info.p95Ms.toFixed(4)),
    frameMs: Number(info.frameMs.toFixed(4)),
    drawCalls: info.drawCalls,
    quads: info.quads,
    glError: info.glError,
    rendererErrors: info.errors,
    loadedChunks: info.loadedChunks,
    sections: info.sections,
    meshQueue: info.meshQueue,
    screenshot: `${evidenceDir}/P2-033-browser.png`,
    pass: !failed,
  };
  writeFileSync(`${evidenceDir}/P2-033-perf.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  console.log(
    `PERF CHECK ${result.pass ? "PASS" : "FAIL"} renderEnv=${renderEnv} fps=${result.fps} p95=${result.p95Ms}ms boot=${result.bootMs}ms wall=${bootWallMs}ms`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
