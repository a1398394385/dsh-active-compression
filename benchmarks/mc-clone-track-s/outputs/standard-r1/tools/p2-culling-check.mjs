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

const statSubset = (stats) => ({
  drawCalls: stats.drawCalls,
  quads: stats.quads,
  triangles: stats.triangles,
  fps: stats.fps,
  frameMs: stats.frameMs,
  p95Ms: stats.p95Ms,
  errors: stats.errors,
});

try {
  await page.goto(`${baseUrl}/?rd=8&ui=f3&time=day`, { waitUntil: "load" });
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && api.renderer.stats.sections > 20 && api.renderer.stats.frames > 15;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(500);
  const renderDistance = await page.evaluate(() => window.mc.rendererOptions().renderDistance);
  if (renderDistance !== 8) fail(`默认视距应为 8，实际 ${renderDistance}`);
  const normal = await page.evaluate(() => ({ ...window.mc.renderer.stats }));
  await page.waitForTimeout(500);
  const normalFps = await page.evaluate(() => ({ ...window.mc.renderer.stats }));
  await page.evaluate(() => window.mc.setView(35, -89));
  await page.waitForTimeout(250);
  const lookingUp = await page.evaluate(() => ({ ...window.mc.renderer.stats }));
  await page.screenshot({ path: `${evidenceDir}/P2-027-sky-up.png` });
  await page.evaluate(() => window.mc.setView(35, 18));
  await page.waitForTimeout(250);
  await page.evaluate(() => window.mc.renderer.setRenderDistance(1));
  await page.waitForTimeout(300);
  const distance1 = await page.evaluate(() => ({ ...window.mc.renderer.stats }));
  await page.evaluate(() => window.mc.renderer.setRenderDistance(8));
  await page.waitForTimeout(500);
  const restored = await page.evaluate(() => ({ ...window.mc.renderer.stats }));

  if (!(lookingUp.quads <= normal.quads * 0.25)) {
    fail(`抬头后 quads 未显著下降: normal=${normal.quads} up=${lookingUp.quads}`);
  }
  if (!(lookingUp.drawCalls <= normal.drawCalls * 0.5)) {
    fail(`抬头后 drawCalls 未显著下降: normal=${normal.drawCalls} up=${lookingUp.drawCalls}`);
  }
  if (!(distance1.quads < normal.quads * 0.8)) {
    fail(`视距 1 未减少提交 quads: normal=${normal.quads} rd1=${distance1.quads}`);
  }
  if (distance1.drawCalls >= normal.drawCalls) {
    fail(`视距 1 未减少 drawCalls: normal=${normal.drawCalls} rd1=${distance1.drawCalls}`);
  }
  if (renderEnv === "gpu" && normalFps.fps < 60) fail(`GPU 视距 8 fps ${normalFps.fps} < 60`);
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  if (normal.errors !== 0 || lookingUp.errors !== 0 || distance1.errors !== 0) fail("renderer errors 非零");
  const report = {
    renderEnv,
    renderer,
    glVersion,
    renderDistance,
    normal: statSubset(normal),
    normalFrame: statSubset(normalFps),
    lookingUp: statSubset(lookingUp),
    distance1: statSubset(distance1),
    restored: statSubset(restored),
    pass: !failed,
  };
  writeFileSync(`${evidenceDir}/P2-027-culling.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  console.log(
    `CULLING CHECK ${report.pass ? "PASS" : "FAIL"} normalDraw=${normal.drawCalls}/${normal.quads} upDraw=${lookingUp.drawCalls}/${lookingUp.quads} rd1Draw=${distance1.drawCalls}/${distance1.quads} fps=${normalFps.fps}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
