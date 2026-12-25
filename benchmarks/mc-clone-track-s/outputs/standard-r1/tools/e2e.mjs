#!/usr/bin/env node
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const screenshotPath = argValue("--screenshot", null);

const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

try {
  await page.goto(`${baseUrl}/?diag=1&workers=4`, { waitUntil: "load" });
  await page.waitForTimeout(3000);
  const title = await page.title();
  if (!title.startsWith("DIAG ")) {
    fail(`diag 标题不是 DIAG {...}: ${title}`);
  } else {
    const payload = JSON.parse(title.slice("DIAG ".length));
    console.log(`DIAG title: ${title}`);
    if (payload.err !== 0) fail(`diag err !== 0: ${payload.err}`);
    if (!String(payload.gl ?? "").includes("WebGL 2")) fail(`diag gl 版本异常: ${payload.gl}`);
    if (!payload.center) fail("diag 缺少 center");
    if (!(payload.drawCalls > 0)) fail(`diag drawCalls=${payload.drawCalls}`);
    if (!(payload.quads > 0)) fail(`diag quads=${payload.quads}`);
  }

  await page.goto(`${baseUrl}/`, { waitUntil: "load" });
  await page.waitForTimeout(1000);
  const info = await page.evaluate(() => {
    const canvas = document.getElementById("game");
    const gl = canvas instanceof HTMLCanvasElement ? canvas.getContext("webgl2") : null;
    const debug = window.mc;
    return {
      canvas: canvas instanceof HTMLCanvasElement,
      canvasWidth: canvas instanceof HTMLCanvasElement ? canvas.width : 0,
      canvasHeight: canvas instanceof HTMLCanvasElement ? canvas.height : 0,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      loadingPresent: Boolean(document.getElementById("loading")),
      loadingHidden: document.getElementById("loading")?.classList.contains("hidden") ?? false,
      hasWebGL2: Boolean(gl),
      glError: gl ? gl.getError() : -1,
      debug: debug
        ? {
            fps: debug.stats.fps,
            frames: debug.stats.frames,
            drawCalls: debug.stats.drawCalls,
            quads: debug.stats.quads,
            glErrors: debug.stats.errors,
            state: debug.state(),
            renderInfo: debug.renderer.getRenderInfo(),
          }
        : null,
    };
  });
  console.log("page info:", JSON.stringify(info));
  if (!info.canvas) fail("缺少 #game canvas");
  if (!info.hasWebGL2) fail("WebGL2 上下文不可用");
  if (info.glError !== 0) fail(`gl.getError()=${info.glError}`);
  if (info.loadingPresent) fail("#loading 遮罩在 Playing 后 600ms 未移除");
  if (!info.debug) fail("缺少调试入口");
  if (info.debug) {
    if (info.debug.state !== "Playing") fail(`状态不是 Playing: ${info.debug.state}`);
    if (info.debug.drawCalls <= 0 || info.debug.quads <= 0) fail("drawCalls/quads 未产生绘制");
    if (info.debug.frames <= 0) fail("渲染循环未运行");
    if (info.debug.glErrors !== 0) fail(`渲染器累计 GL 错误 ${info.debug.glErrors}`);
    if (renderEnv === "gpu" && info.debug.fps < 60) fail(`硬件 GPU 帧率 ${info.debug.fps.toFixed(2)} < 60`);
  }
  if (info.canvasWidth < 1280 || info.canvasHeight < 720) {
    fail(`canvas 尺寸不足 1280x720: ${info.canvasWidth}x${info.canvasHeight}`);
  }
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);

  const overlayPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const overlayErrors = attachErrorCollectors(overlayPage);
  await overlayPage.route("**/assets/*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  await overlayPage.goto(`${baseUrl}/`, { waitUntil: "commit" });
  await overlayPage.waitForSelector("#loading", { timeout: 3000 });
  const overlay = await overlayPage.evaluate(() => {
    const el = document.getElementById("loading");
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      text: el.textContent?.trim() ?? "",
      background: style.backgroundColor,
      zIndex: style.zIndex,
      display: style.display,
      opacity: style.opacity,
    };
  });
  console.log("loading overlay while JS delayed:", JSON.stringify(overlay));
  if (!overlay || !overlay.text.includes("MC WORLD")) fail("首帧前未显示 MC WORLD 遮罩");
  if (!overlay || overlay.background !== "rgb(16, 20, 24)") fail(`加载遮罩背景不是 #101418: ${overlay?.background}`);
  if (!overlay || overlay.zIndex !== "10") fail(`加载遮罩 z-index 不是 10: ${overlay?.zIndex}`);
  await overlayPage.waitForLoadState("load");
  await overlayPage.waitForTimeout(1000);
  const overlayRemoved = await overlayPage.evaluate(() => !document.getElementById("loading"));
  if (!overlayRemoved) fail("JS 加载完成后 #loading 遮罩未在 600ms 后移除");
  if (overlayErrors.length > 0) fail(`遮罩页错误: ${overlayErrors.join("; ")}`);
  await overlayPage.close();

  await page.goto(`${baseUrl}/?ui=profiler`, { waitUntil: "load" });
  await page.waitForTimeout(1000);
  const panel = await page.evaluate(() => {
    const el = document.getElementById("profiler-panel");
    if (!el) return null;
    const rows = [...el.querySelectorAll(".profiler-row")].map((r) => r.textContent ?? "");
    return { rowCount: rows.length, text: rows.join("\n"), rows };
  });
  console.log("profiler panel:", JSON.stringify(panel));
  if (!panel || panel.rowCount !== 3) fail(`profiler 面板不是 3 行: ${panel?.rowCount}`);
  else {
    const text = panel.text;
    for (const token of ["fps", "帧", "ms", "p95", "采样帧数", "区块数", "实体数", "网格队列", "内存", "MB"]) {
      if (!text.includes(token)) fail(`profiler 面板缺少文本 ${token}`);
    }
    if (!/帧 \d+\.\d{2}ms/.test(text)) fail("profiler 面板缺少 帧 xx.xxms");
    if (!/p95 \d+\.\d{2}ms/.test(text)) fail("profiler 面板缺少 p95 xx.xxms");
  }
  const hashCheck = await page.evaluate(() => {
    const debug = window.mc;
    return {
      bytes: debug.hashBytes([0, 1, 2, 250, 255]),
      u32: debug.hashUint32(0x11223344, 0xdeadbeef),
      strings: debug.hashStrings("ab", "c"),
    };
  });
  const nodeHash = await import("../packages/math/src/hash.ts");
  const nodeExpected = {
    bytes: nodeHash.hashBytes([0, 1, 2, 250, 255]),
    u32: nodeHash.hashUint32(0x11223344, 0xdeadbeef),
    strings: nodeHash.hashStrings("ab", "c"),
  };
  console.log("hash cross-platform browser:", JSON.stringify(hashCheck), "node:", JSON.stringify(nodeExpected));
  if (hashCheck.bytes !== nodeExpected.bytes) fail("浏览器与 Node hashBytes 不一致");
  if (hashCheck.u32 !== nodeExpected.u32) fail("浏览器与 Node hashUint32 不一致");
  if (hashCheck.strings !== nodeExpected.strings) fail("浏览器与 Node hashStrings 不一致");

  const mcCheck = await page.evaluate(() => {
    const api = window.mc;
    if (!api) return { ok: false, error: "window.mc 缺失" };
    const keys = [
      "world",
      "renderer",
      "stats",
      "hash",
      "teleport",
      "setBlock",
      "getBlock",
      "gen",
      "chunkHash",
      "time",
      "fly",
    ];
    const missing = keys.filter((k) => !(k in api));
    const beforeBlock = api.getBlock(0, 64, 0);
    const hash2 = api.hash(2);
    const timeVal = api.time();
    const genResult = api.gen(0);
    const chunkHash = api.chunkHash(0, 0);
    const tp = api.teleport(12, 70, -9);
    const flyOn = api.fly(true);
    const blockPos = { x: 321, y: 70, z: -123 };
    const setOk = api.setBlock(blockPos.x, blockPos.y, blockPos.z, "mc:stone");
    const afterBlock = api.getBlock(blockPos.x, blockPos.y, blockPos.z);
    return {
      ok: true,
      missing,
      state: api.state(),
      hash2,
      hash2Valid: typeof hash2 === "string" && /^[0-9a-f]{16}$/.test(hash2),
      beforeBlock,
      beforeBlockIsString: typeof beforeBlock === "string" && beforeBlock.startsWith("mc:"),
      timeVal,
      timeIsNumber: typeof timeVal === "number",
      blockPos,
      setOk,
      afterBlock,
      genResult,
      chunkHashValid: typeof chunkHash === "string" && /^[0-9a-f]{16}$/.test(chunkHash),
      tp,
      flyOn,
    };
  });
  console.log("window.mc check:", JSON.stringify(mcCheck));
  if (!mcCheck.ok) fail(String(mcCheck.error));
  else {
    if (mcCheck.missing.length > 0) fail(`window.mc 缺少入口: ${mcCheck.missing.join(",")}`);
    if (mcCheck.state !== "Playing") fail(`mc.state()=${mcCheck.state}`);
    if (!mcCheck.hash2Valid) fail(`mc.hash(2) 非 16 位十六进制: ${mcCheck.hash2}`);
    if (!mcCheck.beforeBlockIsString) fail(`mc.getBlock(0,64,0)=${mcCheck.beforeBlock}`);
    if (!mcCheck.timeIsNumber) fail(`mc.time() 非数值: ${mcCheck.timeVal}`);
    if (!mcCheck.setOk || mcCheck.afterBlock !== "mc:stone") {
      fail(`setBlock/getBlock 往返失败: ${mcCheck.setOk}/${mcCheck.afterBlock}`);
    }
    if (!mcCheck.chunkHashValid) fail(`mc.chunkHash(0,0) 非 16 位十六进制: ${mcCheck.chunkHash}`);
  }

  const crashPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const crashConsoleErrors = [];
  const crashPageErrors = [];
  crashPage.on("console", (msg) => {
    if (msg.type() === "error") crashConsoleErrors.push(msg.text());
  });
  crashPage.on("pageerror", (err) => crashPageErrors.push(err.message));
  await crashPage.goto(`${baseUrl}/`, { waitUntil: "load" });
  await crashPage.waitForTimeout(800);
  await crashPage.evaluate(() => {
    setTimeout(() => {
      throw new Error("e2e-boom");
    }, 0);
  });
  await crashPage.waitForSelector("#crash-screen", { state: "visible", timeout: 3000 });
  const crashInfo = await crashPage.evaluate(() => {
    const screen = document.getElementById("crash-screen");
    const report = document.getElementById("crash-report");
    const exportBtn = document.getElementById("crash-export");
    return {
      visible: screen ? getComputedStyle(screen).display !== "none" : false,
      report: report?.textContent ?? "",
      exportText: exportBtn?.textContent ?? "",
    };
  });
  console.log("crash screen:", JSON.stringify({
    visible: crashInfo.visible,
    hasBoom: crashInfo.report.includes("e2e-boom"),
    hasSnapshotSection: crashInfo.report.includes("世界快照"),
    hasGuide: crashInfo.report.includes("恢复指引"),
    exportText: crashInfo.exportText,
  }));
  if (!crashInfo.visible) fail("未捕获异常未显示可见崩溃屏");
  if (!crashInfo.report.includes("e2e-boom")) fail("崩溃报告缺少 e2e-boom");
  if (!crashInfo.report.includes("世界快照")) fail("崩溃报告缺少世界快照");
  if (!crashInfo.report.includes("恢复指引")) fail("崩溃报告缺少恢复指引");
  if (!crashInfo.exportText.includes("导出世界快照")) fail("崩溃屏缺少导出世界快照按钮");
  try {
    const downloadPromise = crashPage.waitForEvent("download", { timeout: 3000 });
    await crashPage.click("#crash-export");
    const download = await downloadPromise;
    console.log(`crash snapshot download: ${download.suggestedFilename()}`);
  } catch (err) {
    fail(`导出世界快照下载失败: ${err.message}`);
  }
  console.log(`crash page errors (expected): ${crashPageErrors.length}`);
  await crashPage.close();

  await page.goto(`${baseUrl}/`, { waitUntil: "load" });
  await page.waitForTimeout(800);
  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath });
    console.log(`screenshot saved: ${screenshotPath}`);
  }
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  console.log(
    `E2E ${failed ? "FAIL" : "PASS"} renderEnv=${renderEnv} renderer=${renderer} gl=${glVersion}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
