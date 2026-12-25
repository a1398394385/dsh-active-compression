#!/usr/bin/env node
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const screenshotPath = argValue(
  "--screenshot",
  "docs/evidence/p2/P2-003-f3-biome.png",
);

const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

try {
  await page.goto(`${baseUrl}/?ui=f3`, { waitUntil: "load" });
  await page.waitForTimeout(1000);
  const initial = await page.evaluate(() => {
    const overlay = document.getElementById("f3-overlay");
    const mc = window.mc;
    return {
      overlayVisible: overlay ? getComputedStyle(overlay).display !== "none" : false,
      overlayText: overlay?.textContent ?? "",
      biome: mc ? mc.biome() : null,
      state: mc ? mc.state() : null,
      canvas: document.getElementById("game") instanceof HTMLCanvasElement
        ? [document.getElementById("game").width, document.getElementById("game").height]
        : [0, 0],
    };
  });
  console.log("F3 initial:", JSON.stringify(initial));
  if (!initial.overlayVisible) fail("F3 面板未显示");
  if (!initial.overlayText.includes("biome ")) fail("F3 面板缺少 biome 行");
  if (initial.state !== "Playing") fail(`mc.state()=${initial.state}`);
  if (initial.canvas[0] < 1280 || initial.canvas[1] < 720) fail(`canvas 尺寸不足: ${initial.canvas}`);

  const samples = [];
  const seen = new Set();
  for (let x = 0; x <= 2000; x += 50) {
    const sample = await page.evaluate((wx) => {
      const mc = window.mc;
      mc.teleport(wx, 80, 0);
      const overlay = document.getElementById("f3-overlay");
      return {
        x: wx,
        biome: mc.biome(),
        overlayText: overlay?.textContent ?? "",
      };
    }, x);
    if (!sample.overlayText.includes("biome ")) fail(`x=${x} F3 面板未显示 biome`);
    samples.push(sample);
    seen.add(sample.biome);
  }
  const nonOcean = [...seen].filter((b) => b !== "ocean" && b !== "deep_ocean");
  console.log(
    "F3 flyover:",
    JSON.stringify({
      samples: samples.length,
      distinct: [...seen],
      nonOcean,
      first: samples[0],
      last: samples[samples.length - 1],
    }),
  );
  if (nonOcean.length < 3) fail(`飞越 2000 格仅见 ${nonOcean.length} 种非海洋群系 (<3)`);
  await page.evaluate(() => window.mc.teleport(1000, 80, 0));
  await page.waitForTimeout(300);
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  await page.screenshot({ path: screenshotPath });
  console.log(`P2 F3 screenshot saved: ${screenshotPath}`);
  console.log(
    `P2 biome F3 ${failed ? "FAIL" : "PASS"} renderEnv=${renderEnv} renderer=${renderer} gl=${glVersion}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

