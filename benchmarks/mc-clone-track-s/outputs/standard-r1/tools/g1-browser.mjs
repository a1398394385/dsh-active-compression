#!/usr/bin/env node
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const screenshotPath = argValue(
  "--screenshot",
  "docs/evidence/phase-gates/G1/g1-profiler-1280x720.png",
);

const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

try {
  await page.goto(`${baseUrl}/?ui=profiler`, { waitUntil: "load" });
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const canvas = document.getElementById("game");
    const gl = canvas instanceof HTMLCanvasElement ? canvas.getContext("webgl2") : null;
    const panel = document.getElementById("profiler-panel");
    const mc = window.mc;
    return {
      canvasWidth: canvas instanceof HTMLCanvasElement ? canvas.width : 0,
      canvasHeight: canvas instanceof HTMLCanvasElement ? canvas.height : 0,
      hasWebGL2: Boolean(gl),
      glError: gl ? gl.getError() : -1,
      panelRows: panel ? panel.querySelectorAll(".profiler-row").length : 0,
      panelText: panel?.textContent ?? "",
      state: mc ? mc.state() : null,
      hash2: mc ? mc.hash(2) : null,
      block: mc ? mc.getBlock(0, 64, 0) : null,
    };
  });
  console.log("G1 browser info:", JSON.stringify(info));
  if (!info.hasWebGL2) fail("WebGL2 不可用");
  if (info.glError !== 0) fail(`gl.getError()=${info.glError}`);
  if (info.panelRows !== 3) fail(`profiler 面板行数=${info.panelRows}`);
  if (!info.panelText.includes("区块数")) fail("profiler 面板缺少区块数");
  if (info.state !== "Playing") fail(`mc.state()=${info.state}`);
  if (!/^[0-9a-f]{16}$/.test(String(info.hash2 ?? ""))) fail(`mc.hash(2) 异常: ${info.hash2}`);
  if (typeof info.block !== "string") fail(`mc.getBlock 异常: ${info.block}`);
  if (info.canvasWidth < 1280 || info.canvasHeight < 720) {
    fail(`canvas 尺寸不足 1280x720: ${info.canvasWidth}x${info.canvasHeight}`);
  }
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  await page.screenshot({ path: screenshotPath });
  console.log(`G1 screenshot saved: ${screenshotPath}`);
  console.log(
    `G1 browser ${failed ? "FAIL" : "PASS"} renderEnv=${renderEnv} renderer=${renderer} gl=${glVersion}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

