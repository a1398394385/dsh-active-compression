#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";
import { comparePngBuffers } from "./png-diff.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const outputPath = argValue("--out", "docs/perf/P2-022-greedy-parity.json");
const evidenceDir = "docs/evidence/p2";
mkdirSync(evidenceDir, { recursive: true });

const cameraSpecs = [
  { name: "spawn-yaw0", yaw: 0, pitch: 16, dx: 0, dy: 0, dz: 0 },
  { name: "spawn-yaw60", yaw: 60, pitch: 16, dx: 0, dy: 0, dz: 0 },
  { name: "spawn-yaw120", yaw: 120, pitch: 18, dx: 0, dy: 0, dz: 0 },
  { name: "spawn-yaw180", yaw: 180, pitch: 18, dx: 0, dy: 0, dz: 0 },
  { name: "spawn-yaw240", yaw: 240, pitch: 22, dx: 0, dy: 0, dz: 0 },
  { name: "spawn-yaw300", yaw: 300, pitch: 22, dx: 0, dy: 0, dz: 0 },
];

const { browser, page: probePage, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = [];
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

async function loadScene(mode) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors = attachErrorCollectors(page);
  await page.goto(`${baseUrl}/?greedy=${mode === "greedy" ? "1" : "0"}`, { waitUntil: "load" });
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && api.renderer.stats.sections > 20 && api.renderer.stats.frames > 10;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
  return { page, pageErrors };
}

try {
  const plainScene = await loadScene("plain");
  const greedyScene = await loadScene("greedy");
  const basePose = await plainScene.page.evaluate(() => {
    const p = window.mc.camera.position;
    return { x: p.x, y: p.y, z: p.z };
  });

  const camerasReport = [];
  const screenshots = [];
  let greedyQuadsTotal = 0;
  let plainQuadsTotal = 0;
  let maxDiffPct = 0;
  for (let i = 0; i < cameraSpecs.length; i++) {
    const spec = cameraSpecs[i];
    const pose = {
      x: basePose.x + spec.dx,
      y: basePose.y + spec.dy,
      z: basePose.z + spec.dz,
      yaw: spec.yaw,
      pitch: spec.pitch,
    };
    const plainPath = `${evidenceDir}/P2-022-cam${i}-plain.png`;
    const greedyPath = `${evidenceDir}/P2-022-cam${i}-greedy.png`;
    await plainScene.page.evaluate((p) => {
      window.mc.setPose(p.x, p.y, p.z, p.yaw, p.pitch);
    }, pose);
    await greedyScene.page.evaluate((p) => {
      window.mc.setPose(p.x, p.y, p.z, p.yaw, p.pitch);
    }, pose);
    await plainScene.page.waitForTimeout(120);
    await greedyScene.page.waitForTimeout(120);
    const plainStats = await plainScene.page.evaluate(() => ({ ...window.mc.renderer.stats }));
    const greedyStats = await greedyScene.page.evaluate(() => ({ ...window.mc.renderer.stats }));
    const plainBuf = await plainScene.page.screenshot({ path: plainPath });
    const greedyBuf = await greedyScene.page.screenshot({ path: greedyPath });
    const diff = await comparePngBuffers(browser, plainBuf, greedyBuf, 8);
    if (!diff || diff.mismatchSize) fail(`相机 ${spec.name} 截图尺寸不一致`);
    const diffPct = diff?.diffPct ?? 100;
    if (diffPct > maxDiffPct) maxDiffPct = diffPct;
    plainQuadsTotal += plainStats.quads;
    greedyQuadsTotal += greedyStats.quads;
    camerasReport.push({
      name: spec.name,
      yaw: spec.yaw,
      pitch: spec.pitch,
      plainQuads: plainStats.quads,
      greedyQuads: greedyStats.quads,
      diffPct: Number(diffPct.toFixed(4)),
      exactDiffPct: Number((diff?.exactDiffPct ?? 0).toFixed(4)),
      maxDelta: diff?.maxDelta ?? 255,
      plainDrawCalls: plainStats.drawCalls,
      greedyDrawCalls: greedyStats.drawCalls,
      plainScreenshot: plainPath,
      greedyScreenshot: greedyPath,
    });
    screenshots.push(plainPath, greedyPath);
  }
  if (plainScene.pageErrors.length > 0) fail(`plain 页面错误: ${plainScene.pageErrors.join("; ")}`);
  if (greedyScene.pageErrors.length > 0) fail(`greedy 页面错误: ${greedyScene.pageErrors.join("; ")}`);
  await plainScene.page.close();
  await greedyScene.page.close();

  const pass = maxDiffPct <= 1.0 && greedyQuadsTotal < plainQuadsTotal;
  if (maxDiffPct > 1.0) fail(`maxDiffPct=${maxDiffPct.toFixed(4)}% > 1.0%`);
  if (!(greedyQuadsTotal < plainQuadsTotal)) fail(`greedyQuads=${greedyQuadsTotal} ≥ plainQuads=${plainQuadsTotal}`);
  const report = {
    method: "Playwright 硬件 GPU 优先真实渲染，同机位 greedy=1 vs greedy=0 页面截图逐像素对比（通道差阈值 8/255）",
    renderEnv,
    renderer,
    glVersion,
    seed: 20260101,
    cameras: camerasReport,
    cameraCount: cameraSpecs.length,
    greedyQuads: greedyQuadsTotal,
    plainQuads: plainQuadsTotal,
    reductionPct: Number((((plainQuadsTotal - greedyQuadsTotal) / Math.max(1, plainQuadsTotal)) * 100).toFixed(3)),
    maxDiffPct: Number(maxDiffPct.toFixed(4)),
    targetPct: 0.5,
    limitPct: 1.0,
    pass,
    screenshots,
  };
  const absOut = resolve(outputPath);
  writeFileSync(absOut, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, cameras: camerasReport.map((c) => ({ name: c.name, plainQuads: c.plainQuads, greedyQuads: c.greedyQuads, diffPct: c.diffPct })) }));
  console.log(`GREEDY PARITY ${pass && !failed ? "PASS" : "FAIL"} diff=${report.maxDiffPct}% plainQuads=${plainQuadsTotal} greedyQuads=${greedyQuadsTotal}`);
} finally {
  await probePage.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
