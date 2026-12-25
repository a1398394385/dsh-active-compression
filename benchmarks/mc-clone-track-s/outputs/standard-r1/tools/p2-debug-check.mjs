#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";
import { comparePngBuffers } from "./png-diff.mjs";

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

async function ready() {
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && s.sections > 20 && api.renderer.stats.frames > 15;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
}

try {
  await page.goto(`${baseUrl}/?rd=8&time=day`, { waitUntil: "load" });
  await ready();
  const default1 = await page.screenshot({ path: `${evidenceDir}/P2-029-default-run1.png` });
  await page.waitForTimeout(300);
  const default2 = await page.screenshot({ path: `${evidenceDir}/P2-029-default-run2.png` });
  const defaultDiff = await comparePngBuffers(browser, default1, default2, 8);
  const defaultDiffPct = defaultDiff?.diffPct ?? 100;
  if (defaultDiffPct >= 0.5) fail(`默认画面连续两次采集差异 ${defaultDiffPct}% ≥ 0.5%`);

  const invalid = await page.evaluate(() => {
    const value = window.mc.setDebugMode("bogus-mode");
    return { value, state: window.mc.debugState() };
  });
  if (invalid.value !== "off" || invalid.state.mode !== "off") fail("非法调试模式未回退 off");

  const views = [];
  for (const mode of ["light", "normal", "wireframe"]) {
    await page.evaluate((m) => window.mc.setDebugMode(m), mode);
    await page.waitForTimeout(260);
    const state = await page.evaluate(() => window.mc.debugState());
    if (state.mode !== mode) fail(`模式 ${mode} 未生效`);
    const path = `${evidenceDir}/P2-029-${mode}.png`;
    const buf = await page.screenshot({ path });
    const diff = await comparePngBuffers(browser, default1, buf, 8);
    const diffPct = diff?.diffPct ?? 0;
    if (diffPct <= 1) fail(`调试视图 ${mode} 相对默认画面差异 ${diffPct}% ≤ 1%`);
    views.push({ mode, diffPct: Number(diffPct.toFixed(4)), screenshot: path });
    await page.evaluate(() => window.mc.setDebugMode("off"));
    await page.waitForTimeout(140);
  }

  const bordersOn = await page.evaluate(() => {
    const on = window.mc.setChunkBorders(true);
    return { on, state: window.mc.debugState() };
  });
  if (!bordersOn.on || !bordersOn.state.chunkBorders) fail("区块边界叠加层未开启");
  await page.waitForTimeout(260);
  const bordersPath = `${evidenceDir}/P2-029-borders.png`;
  const bordersBuf = await page.screenshot({ path: bordersPath });
  const bordersDiff = await comparePngBuffers(browser, default1, bordersBuf, 8);
  const bordersDiffPct = bordersDiff?.diffPct ?? 0;
  if (bordersDiffPct <= 1) fail(`区块边界叠加层相对默认画面差异 ${bordersDiffPct}% ≤ 1%`);
  views.push({ mode: "borders", diffPct: Number(bordersDiffPct.toFixed(4)), screenshot: bordersPath });
  await page.evaluate(() => window.mc.setChunkBorders(false));
  await page.waitForTimeout(160);
  const finalState = await page.evaluate(() => window.mc.debugState());
  if (finalState.mode !== "off" || finalState.chunkBorders) fail("调试开关未能恢复默认状态");
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);

  const report = {
    renderEnv,
    renderer,
    glVersion,
    defaultDiffPct: Number(defaultDiffPct.toFixed(4)),
    invalidModeFallback: invalid.value,
    views,
    toggles: ["light", "normal", "wireframe", "borders"],
    finalState,
    pass: !failed,
  };
  writeFileSync(`${evidenceDir}/P2-029-debug.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  console.log(
    `DEBUG CHECK ${report.pass ? "PASS" : "FAIL"} defaultDiff=${report.defaultDiffPct}% views=${views.map((v) => `${v.mode}:${v.diffPct}%`).join(",")}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
