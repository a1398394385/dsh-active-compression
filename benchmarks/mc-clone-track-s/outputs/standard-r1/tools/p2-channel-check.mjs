#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";
import { comparePngBuffers } from "./png-diff.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const evidenceDir = "docs/evidence/p2";
const perfDir = "docs/perf";
mkdirSync(evidenceDir, { recursive: true });
mkdirSync(perfDir, { recursive: true });
const { browser, page: probePage, renderEnv, renderer, glVersion } = await launchBrowser();
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

async function readiness(page) {
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && s.sections > 20 && api.renderer.stats.frames > 10;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(350);
}

async function captureScene(name, suffix) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = attachErrorCollectors(page);
  if (name === "underwater") {
    await page.goto(`${baseUrl}/?demo=water&time=6000`, { waitUntil: "load" });
  } else {
    await page.goto(`${baseUrl}/?demo=glass&time=6000`, { waitUntil: "load" });
  }
  await page.waitForFunction(() => Boolean(window.mc && window.mc.streamingStats), { timeout: 15000 });
  await readiness(page);
  await page.waitForTimeout(400);
  const stats = await page.evaluate(() => ({ ...window.mc.renderer.stats }));
  const path = `${evidenceDir}/P2-025-${name}-${suffix}.png`;
  const buf = await page.screenshot({ path });
  const pageErrors = [...errors];
  await page.close();
  return { path, buf, stats, errors: pageErrors };
}

try {
  const scenes = [];
  for (const name of ["underwater", "glass-water"]) {
    const run1 = await captureScene(name, "run1");
    const run2 = await captureScene(name, "run2");
    if (run1.errors.length > 0) fail(`${name} run1 页面错误: ${run1.errors.join("; ")}`);
    if (run2.errors.length > 0) fail(`${name} run2 页面错误: ${run2.errors.join("; ")}`);
    const diff = await comparePngBuffers(browser, run1.buf, run2.buf, 8);
    const diffPct = diff?.diffPct ?? 100;
    if (diffPct >= 0.5) fail(`${name} 同构建复跑差异 ${diffPct}% ≥ 0.5%`);
    if (run1.stats.drawCalls <= 1) fail(`${name} 场景未绘制世界 drawCalls=${run1.stats.drawCalls}`);
    if (run1.stats.errors !== 0) fail(`${name} renderer errors=${run1.stats.errors}`);
    scenes.push({
      name,
      run1: run1.stats,
      run2: run2.stats,
      diffPct: Number(diffPct.toFixed(4)),
      exactDiffPct: Number((diff?.exactDiffPct ?? 0).toFixed(4)),
      screenshot: run1.path,
      screenshotRun2: run2.path,
    });
  }
  const report = {
    renderEnv,
    renderer,
    glVersion,
    scenes,
    visualBaselineLimitPct: 0.5,
    pass: !failed,
  };
  writeFileSync(`${perfDir}/P2-025-channels.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  console.log(`CHANNEL CHECK ${report.pass ? "PASS" : "FAIL"} renderEnv=${renderEnv}`);
} finally {
  await probePage.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
