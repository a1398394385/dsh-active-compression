#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";
import { comparePngBuffers, composeComparisonPng } from "./png-diff.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const updateBaseline = process.argv.includes("--update-baseline");
const baselineDir = resolve(argValue("--baseline-dir", "docs/screenshots/baseline"));
const compareDir = resolve(argValue("--compare-dir", "docs/screenshots/comparisons"));
const explicitThreshold = argValue("--threshold", null);
const onlyScenario = argValue("--scenario", null);
const SAME_BUILD_THRESHOLD = 0.5;
const CROSS_BUILD_THRESHOLD = 2.0;

const SCENARIOS = [
  {
    name: "spawn-island",
    params: { seed: "20260101", time: "day" },
    pose: { x: 8, y: 110, z: 8, yaw: 35, pitch: 18 },
  },
  {
    name: "spawn-seed12345",
    params: { seed: "12345", time: "day" },
    pose: { x: 8, y: 110, z: 8, yaw: 35, pitch: 18 },
  },
  {
    name: "cam-forest",
    params: { seed: "12345", time: "day" },
    pose: { x: 8, y: 108, z: 8, yaw: 60, pitch: 22 },
  },
  {
    name: "canyon",
    params: { seed: "42", time: "day" },
    pose: { x: 8, y: 112, z: 8, yaw: 45, pitch: 25 },
  },
  {
    name: "third-person",
    params: { seed: "12345", time: "day" },
    pose: { x: 8, y: 114, z: 24, yaw: 35, pitch: 28 },
  },
  {
    name: "ao-corner",
    params: { seed: "20260101", time: "day" },
    pose: { x: 8, y: 93, z: 8, yaw: 300, pitch: 22 },
  },
].filter((scenario) => !onlyScenario || scenario.name === onlyScenario);

mkdirSync(baselineDir, { recursive: true });
mkdirSync(compareDir, { recursive: true });

const { browser, page: probePage, renderEnv, renderer, glVersion } = await launchBrowser();
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

async function captureScenario(scenario) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = attachErrorCollectors(page);
  const query = new URLSearchParams({ ...scenario.params, rd: "8" }).toString();
  await page.goto(`${baseUrl}/?${query}`, { waitUntil: "load" });
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && s.sections > 20 && api.renderer.stats.frames > 12;
    },
    { timeout: 30000 },
  );
  await page.evaluate((pose) => {
    window.mc.setPose(pose.x, pose.y, pose.z, pose.yaw, pose.pitch);
  }, scenario.pose);
  await page.waitForTimeout(320);
  const buildAsset = await page.evaluate(() => {
    const script = document.querySelector('script[src*="assets/index-"]');
    return script?.getAttribute("src") ?? "unknown";
  });
  const stats = await page.evaluate(() => ({ ...window.mc.renderer.stats }));
  const buffer = await page.screenshot();
  const pageErrors = [...errors];
  await page.close();
  if (pageErrors.length > 0) fail(`${scenario.name} 页面错误: ${pageErrors.join("; ")}`);
  if (stats.errors !== 0) fail(`${scenario.name} renderer errors=${stats.errors}`);
  if (stats.drawCalls <= 1 || stats.quads <= 0) fail(`${scenario.name} 未绘制世界`);
  return { buffer, buildAsset, stats };
}

try {
  const manifestPath = join(baselineDir, "manifest.json");
  if (updateBaseline) {
    const entries = [];
    let buildAsset = null;
    for (const scenario of SCENARIOS) {
      const result = await captureScenario(scenario);
      buildAsset = result.buildAsset;
      const filePath = join(baselineDir, `${scenario.name}.png`);
      writeFileSync(filePath, result.buffer);
      entries.push({
        name: scenario.name,
        params: scenario.params,
        pose: scenario.pose,
        file: filePath,
        bytes: result.buffer.length,
        drawCalls: result.stats.drawCalls,
        quads: result.stats.quads,
      });
      console.log(`baseline saved: ${scenario.name} draw=${result.stats.drawCalls} quads=${result.stats.quads}`);
    }
    const manifest = {
      renderEnv,
      renderer,
      glVersion,
      buildAsset,
      sameBuildThresholdPct: SAME_BUILD_THRESHOLD,
      crossBuildThresholdPct: CROSS_BUILD_THRESHOLD,
      scenarios: entries,
    };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`VISUAL BASELINE UPDATED renderEnv=${renderEnv} scenarios=${entries.length}`);
  } else {
    if (!existsSync(manifestPath)) {
      fail(`缺少视觉基线清单 ${manifestPath}，请先运行 --update-baseline`);
    } else {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (String(manifest.renderEnv).toLowerCase() !== String(renderEnv).toLowerCase()) {
        fail(`渲染环境变化: 基线 ${manifest.renderEnv} ≠ 当前 ${renderEnv}，须 --update-baseline 重建并标明 renderEnv`);
      }
      if (manifest.renderer && String(manifest.renderer) !== String(renderer)) {
        fail(`渲染器变化: 基线 ${manifest.renderer} ≠ 当前 ${renderer}，须重建基线`);
      }
      const currentFirst = await (async () => {
        const first = await captureScenario(SCENARIOS[0]);
        return first.buildAsset;
      })();
      const sameBuild = currentFirst === manifest.buildAsset;
      const threshold =
        explicitThreshold !== null
          ? Number(explicitThreshold)
          : sameBuild
            ? SAME_BUILD_THRESHOLD
            : CROSS_BUILD_THRESHOLD;
      if (!Number.isFinite(threshold)) fail(`无效阈值 ${explicitThreshold}`);
      const results = [];
      for (let i = 0; i < SCENARIOS.length; i++) {
        const scenario = SCENARIOS[i];
        const current = i === 0 ? await captureScenario(scenario) : await captureScenario(scenario);
        const baselineFile = join(baselineDir, `${scenario.name}.png`);
        if (!existsSync(baselineFile)) {
          fail(`缺少基线图 ${baselineFile}`);
          continue;
        }
        const baselineBuffer = readFileSync(baselineFile);
        const diff = await comparePngBuffers(browser, baselineBuffer, current.buffer, 8);
        const diffPct = diff?.diffPct ?? 100;
        const compareFile = join(compareDir, `${scenario.name}-compare.png`);
        writeFileSync(compareFile, await composeComparisonPng(browser, baselineBuffer, current.buffer));
        if (diffPct >= threshold) {
          fail(`${scenario.name} 视觉差异 ${diffPct.toFixed(4)}% ≥ 阈值 ${threshold}%`);
        }
        results.push({
          name: scenario.name,
          diffPct: Number(diffPct.toFixed(4)),
          exactDiffPct: Number((diff?.exactDiffPct ?? 0).toFixed(4)),
          maxDelta: diff?.maxDelta ?? 255,
          baseline: baselineFile,
          currentBuildAsset: current.buildAsset,
          compare: compareFile,
        });
      }
      const report = {
        renderEnv,
        renderer,
        glVersion,
        baselineRenderEnv: manifest.renderEnv,
        baselineBuildAsset: manifest.buildAsset,
        currentBuildAsset: currentFirst,
        sameBuild,
        thresholdPct: threshold,
        scenarios: results,
        passed: results.filter((r) => r.diffPct < threshold).length,
        total: SCENARIOS.length,
        pass: !failed,
      };
      writeFileSync(join(compareDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
      console.log(JSON.stringify(report));
      console.log(
        `VISUAL ${report.pass ? "PASS" : "FAIL"} ${report.passed}/${report.total} renderEnv=${renderEnv} sameBuild=${sameBuild} threshold=${threshold}%`,
      );
    }
  }
} finally {
  await probePage.close();
  await browser.close();
}
if (failed) process.exit(1);
