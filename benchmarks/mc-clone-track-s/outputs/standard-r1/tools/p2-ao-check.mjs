#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";
import { comparePngBuffers } from "./png-diff.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const evidenceDir = "docs/evidence/p2";
mkdirSync(evidenceDir, { recursive: true });
const cameraSpecs = [
  { name: "ao-yaw0", yaw: 0, pitch: 16 },
  { name: "ao-yaw60", yaw: 60, pitch: 16 },
  { name: "ao-yaw120", yaw: 120, pitch: 18 },
  { name: "ao-yaw180", yaw: 180, pitch: 18 },
  { name: "ao-yaw240", yaw: 240, pitch: 22 },
  { name: "ao-yaw300", yaw: 300, pitch: 22 },
];

const { browser, page: probePage, renderEnv, renderer, glVersion } = await launchBrowser();
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

async function loadScene(smooth) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors = attachErrorCollectors(page);
  await page.goto(`${baseUrl}/?smooth=${smooth ? "1" : "0"}`, { waitUntil: "load" });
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

async function captureSet(scene, suffix, basePose) {
  const shots = [];
  for (let i = 0; i < cameraSpecs.length; i++) {
    const spec = cameraSpecs[i];
    const path = `${evidenceDir}/P2-023-ao-scene${i}-${suffix}.png`;
    await scene.page.evaluate(
      (pose) => window.mc.setPose(pose.x, pose.y, pose.z, pose.yaw, pose.pitch),
      { ...basePose, yaw: spec.yaw, pitch: spec.pitch },
    );
    await scene.page.waitForTimeout(100);
    const buf = await scene.page.screenshot({ path });
    shots.push({ path, buf, name: spec.name });
  }
  return shots;
}

try {
  const run1 = await loadScene(true);
  const basePose = await run1.page.evaluate(() => {
    const p = window.mc.camera.position;
    return { x: p.x, y: p.y, z: p.z };
  });
  const shots1 = await captureSet(run1, "run1", basePose);
  if (run1.pageErrors.length > 0) fail(`run1 页面错误: ${run1.pageErrors.join("; ")}`);
  await run1.page.close();

  const run2 = await loadScene(true);
  const shots2 = await captureSet(run2, "run2", basePose);
  if (run2.pageErrors.length > 0) fail(`run2 页面错误: ${run2.pageErrors.join("; ")}`);
  await run2.page.close();

  const rerunDiffs = [];
  let maxRerunDiff = 0;
  for (let i = 0; i < shots1.length; i++) {
    const diff = await comparePngBuffers(browser, shots1[i].buf, shots2[i].buf, 8);
    const pct = diff?.diffPct ?? 100;
    rerunDiffs.push({ name: shots1[i].name, diffPct: Number(pct.toFixed(4)), exactDiffPct: Number((diff?.exactDiffPct ?? 0).toFixed(4)) });
    if (pct > maxRerunDiff) maxRerunDiff = pct;
  }
  if (maxRerunDiff >= 0.5) fail(`6 场景同构建复跑差异 ${maxRerunDiff}% ≥ 0.5%`);

  const flat = await loadScene(false);
  const offPath = `${evidenceDir}/P2-023-ao-off.png`;
  await flat.page.evaluate(
    (pose) => window.mc.setPose(pose.x, pose.y, pose.z, pose.yaw, pose.pitch),
    { ...basePose, yaw: 300, pitch: 22 },
  );
  await flat.page.waitForTimeout(120);
  const offBuf = await flat.page.screenshot({ path: offPath });
  const onPath = shots1[5].path;
  const onBuf = shots1[5].buf;
  const aoDiff = await comparePngBuffers(browser, onBuf, offBuf, 8);
  const aoDiffPct = aoDiff?.diffPct ?? 0;
  if (aoDiffPct <= 1) fail(`AO 开启/关闭差异 ${aoDiffPct}% 未 >1%`);
  if (flat.pageErrors.length > 0) fail(`smooth=0 页面错误: ${flat.pageErrors.join("; ")}`);
  await flat.page.close();

  const result = {
    renderEnv,
    renderer,
    glVersion,
    scenes: cameraSpecs.length,
    rerunDiffs,
    maxRerunDiffPct: Number(maxRerunDiff.toFixed(4)),
    rerunLimitPct: 0.5,
    aoOnScreenshot: onPath,
    aoOffScreenshot: offPath,
    aoOnOffDiffPct: Number(aoDiffPct.toFixed(4)),
    pass: maxRerunDiff < 0.5 && aoDiffPct > 1 && !failed,
  };
  writeFileSync(`${evidenceDir}/P2-023-ao.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  console.log(`AO CHECK ${result.pass && !failed ? "PASS" : "FAIL"} maxRerunDiff=${result.maxRerunDiffPct}% aoOnOffDiff=${result.aoOnOffDiffPct}%`);
} finally {
  await probePage.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
