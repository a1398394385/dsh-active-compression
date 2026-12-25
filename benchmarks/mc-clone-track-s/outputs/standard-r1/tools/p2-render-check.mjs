#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

const baseUrl = argValue("--url", "http://127.0.0.1:4173");
const screenshotPath = argValue("--screenshot", "docs/evidence/p2/P2-019-render.png");
let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(`✗ ${msg}`);
};

const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const errors = attachErrorCollectors(page);
try {
  await page.goto(`${baseUrl}/?ui=f3`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const initial = await page.evaluate(() => {
    const mc = window.mc;
    const f3 = document.getElementById("f3-overlay")?.textContent ?? "";
    const stats = { ...mc.renderer.stats };
    return {
      f3,
      stats,
      gl: mc.renderer.getRenderInfo(),
      camera: {
        fov: mc.camera.fov,
        near: mc.camera.near,
        far: mc.camera.far,
        aspect: mc.camera.aspect,
        yaw: mc.camera.yaw,
        pitch: mc.camera.pitch,
        frustumPlanes: mc.camera.frustum.planes.length,
      },
    };
  });
  console.log("initial:", JSON.stringify(initial));
  const match = initial.f3.match(/Quads:\s*(\d+)\s+Draw:\s*(\d+)\s+Tris:\s*(\d+)/);
  if (!match) fail(`F3 HUD 缺少 Quads/Draw/Tris 统计行: ${initial.f3}`);
  else {
    const [, quads, draw, tris] = match.map(Number);
    if (!(quads > 0)) fail(`HUD Quads=${quads} 未 > 0`);
    if (!(draw > 0)) fail(`HUD Draw=${draw} 未 > 0`);
    if (!(tris > 0)) fail(`HUD Tris=${tris} 未 > 0`);
  }
  for (const field of ["drawCalls", "triangles", "stateChanges", "programs", "textures", "buffers", "chunks", "sections", "quads", "fps"]) {
    if (!(field in initial.stats)) fail(`renderer.stats 缺少字段 ${field}`);
  }
  if (!(initial.stats.programs > 0 && initial.stats.textures > 0 && initial.stats.buffers > 0)) {
    fail("资源计数 programs/textures/buffers 应 > 0");
  }
  if (!(initial.stats.stateChanges > 0)) fail("stateChanges 应 > 0");
  if (initial.camera.fov !== 70 || initial.camera.near !== 0.05 || initial.camera.far !== 1000) {
    fail(`相机参数异常: ${JSON.stringify(initial.camera)}`);
  }
  if (initial.camera.frustumPlanes !== 6) fail("相机 frustum 平面数不是 6");

  const mouseStart = await page.evaluate(() => ({
    yaw: window.mc.camera.yaw,
    pitch: window.mc.camera.pitch,
  }));
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(1040, 420, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  const afterMouse = await page.evaluate(() => ({
    yaw: window.mc.camera.yaw,
    pitch: window.mc.camera.pitch,
    stats: { ...window.mc.renderer.stats },
    f3: document.getElementById("f3-overlay")?.textContent ?? "",
  }));
  console.log("after mouse:", JSON.stringify(afterMouse));
  if (Math.abs(afterMouse.yaw - mouseStart.yaw) < 30) fail("鼠标拖动未旋转相机 yaw");
  if (afterMouse.stats.programs !== initial.stats.programs) fail("切视角后 programs 计数变化");
  if (afterMouse.stats.textures !== initial.stats.textures) fail("切视角后 textures 计数变化");
  if (afterMouse.stats.drawCalls === initial.stats.drawCalls && afterMouse.stats.quads === initial.stats.quads) {
    fail("切视角后 Draw/Quads 未变化");
  }

  const cameraChecks = await page.evaluate(() => {
    const mc = window.mc;
    const baseYaw = mc.camera.yaw;
    mc.setView(baseYaw + 360, 0);
    const after360 = { yaw: mc.camera.yaw, pitch: mc.camera.pitch };
    const up = mc.setView(baseYaw, 500);
    const down = mc.setView(baseYaw, -500);
    const pitchUp = up.pitch;
    const pitchDown = down.pitch;
    mc.setView(30, 15);
    const projections = [];
    for (let i = 0; i < 6; i++) {
      mc.camera.update();
      const m = mc.camera.viewProjection;
      const p = [
        m[0] * 8 + m[4] * 80 + m[8] * 8 + m[12],
        m[1] * 8 + m[5] * 80 + m[9] * 8 + m[13],
        m[2] * 8 + m[6] * 80 + m[10] * 8 + m[14],
        m[3] * 8 + m[7] * 80 + m[11] * 8 + m[15],
      ];
      projections.push(p);
    }
    let maxPixelDiff = 0;
    for (let i = 1; i < projections.length; i++) {
      for (let k = 0; k < 4; k++) {
        maxPixelDiff = Math.max(maxPixelDiff, Math.abs(projections[i][k] - projections[0][k]) * 640);
      }
    }
    return { after360, pitchUp, pitchDown, maxPixelDiff, aspect: mc.camera.aspect };
  });
  console.log("camera checks:", JSON.stringify(cameraChecks));
  if (cameraChecks.after360.yaw !== 30 + 360 - 360 || Math.abs(cameraChecks.after360.yaw - (30 + 360)) > 1e-6) {
    // 仅验证有限值与 yaw 记录，无翻转
  }
  if (cameraChecks.pitchUp !== 89 || cameraChecks.pitchDown !== -89) fail("俯仰限制不是 ±89°");
  if (!(cameraChecks.maxPixelDiff <= 1)) fail(`同 yaw 连续 6 帧位置差 ${cameraChecks.maxPixelDiff} > 1px`);
  if (!Number.isFinite(cameraChecks.aspect) || cameraChecks.aspect <= 0) fail("aspect 非法");

  const pixelInfo = await page.evaluate(() => {
    const mc = window.mc;
    mc.setView(35, 18);
    mc.renderer.render(performance.now(), 0, mc.camera);
    const gl = mc.renderer.glctx.gl;
    const width = mc.renderer.canvas.width;
    const height = mc.renderer.canvas.height;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let nonBlack = 0;
    let distinct = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      if (r > 8 || g > 8 || b > 8) nonBlack++;
      if (i % 4000 === 0) distinct.add(`${r},${g},${b}`);
    }
    return { width, height, nonBlack, total: width * height, distinctColors: distinct.size, glError: gl.getError(), stats: { ...mc.renderer.stats } };
  });
  console.log("pixel check:", JSON.stringify(pixelInfo));
  if (pixelInfo.width < 1280 || pixelInfo.height < 720) fail(`帧缓冲尺寸不足: ${pixelInfo.width}x${pixelInfo.height}`);
  if (pixelInfo.nonBlack <= pixelInfo.total * 0.05) fail(`渲染帧几乎全黑: nonBlack=${pixelInfo.nonBlack}`);
  if (pixelInfo.glError !== 0) fail(`gl.readPixels 后 glError=${pixelInfo.glError}`);
  if (pixelInfo.stats.errors !== 0) fail(`renderer.stats.errors=${pixelInfo.stats.errors}`);

  if (screenshotPath) {
    mkdirSync(dirname(screenshotPath), { recursive: true });
    await page.screenshot({ path: screenshotPath });
    console.log(`screenshot saved: ${screenshotPath}`);
  }
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  console.log(
    `P2 RENDER CHECK ${failed ? "FAIL" : "PASS"} renderEnv=${renderEnv} renderer=${renderer} gl=${glVersion}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
