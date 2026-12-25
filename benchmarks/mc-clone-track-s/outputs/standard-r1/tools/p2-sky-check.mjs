#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";
import { samplePngRegion } from "./png-diff.mjs";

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
  await page.goto(`${baseUrl}/?ui=f3&time=day`, { waitUntil: "load" });
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && api.renderer.stats.sections > 20 && api.renderer.stats.frames > 10;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.mc.setPose(8, 260, 8, 0, 0);
  });
  await page.waitForTimeout(300);
  const frameColors = [];
  for (let i = 0; i < 24; i++) {
    const yaw = i * 15;
    await page.evaluate((y) => window.mc.setView(y, 0), yaw);
    await page.waitForTimeout(90);
    const path = `${evidenceDir}/P2-026-sky-frame${String(i).padStart(2, "0")}.png`;
    const buf = await page.screenshot({ path });
    const color = await samplePngRegion(browser, buf, { x: 400, y: 356, width: 480, height: 8 });
    frameColors.push({ yaw, path, color });
  }
  let maxAdjacentDiffPct = 0;
  const diffs = [];
  for (let i = 0; i < frameColors.length; i++) {
    const a = frameColors[i];
    const b = frameColors[(i + 1) % frameColors.length];
    const delta = Math.max(
      Math.abs(a.color.r - b.color.r),
      Math.abs(a.color.g - b.color.g),
      Math.abs(a.color.b - b.color.b),
    );
    const diffPct = (delta / 255) * 100;
    diffs.push({
      from: a.yaw,
      to: b.yaw,
      diffPct: Number(diffPct.toFixed(4)),
      fromColor: {
        r: Number(a.color.r.toFixed(2)),
        g: Number(a.color.g.toFixed(2)),
        b: Number(a.color.b.toFixed(2)),
      },
    });
    if (diffPct > maxAdjacentDiffPct) maxAdjacentDiffPct = diffPct;
  }
  if (maxAdjacentDiffPct >= 2) fail(`相邻 15° 地平线色差 ${maxAdjacentDiffPct}% ≥ 2%`);
  const weather = await page.evaluate(() => {
    const sky = window.mc.rendererOptions().sky;
    window.mc.renderer.setSky({ weather: "rain" });
    const rain = window.mc.rendererOptions().sky;
    window.mc.renderer.setSky({ weather: "thunder" });
    const thunder = window.mc.rendererOptions().sky;
    window.mc.renderer.setSky({ weather: "clear" });
    return {
      clearFogDensity: sky.fogDensity,
      clearFogColor: sky.fogColor,
      rainFogDensity: rain.fogDensity,
      rainFogColor: rain.fogColor,
      thunderFogDensity: thunder.fogDensity,
      thunderFogColor: thunder.fogColor,
      clearHorizon: sky.horizon,
    };
  });
  if (!(weather.rainFogDensity > weather.clearFogDensity)) fail("雨天雾密度未高于晴天");
  if (!(weather.thunderFogDensity > weather.rainFogDensity)) fail("雷暴雾密度未高于雨天");
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  const report = {
    renderEnv,
    renderer,
    glVersion,
    frames: 24,
    yawStepDeg: 15,
    maxAdjacentHorizonDiffPct: Number(maxAdjacentDiffPct.toFixed(4)),
    limitPct: 2,
    diffs,
    weather,
    pass: !failed,
  };
  writeFileSync(`${evidenceDir}/P2-026-sky.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify({
      frames: 24,
      maxAdjacentHorizonDiffPct: report.maxAdjacentHorizonDiffPct,
      weather,
      pass: report.pass,
    }),
  );
  console.log(
    `SKY CHECK ${report.pass ? "PASS" : "FAIL"} maxAdjacentDiff=${report.maxAdjacentHorizonDiffPct}% renderEnv=${renderEnv}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
