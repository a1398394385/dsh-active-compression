#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { attachErrorCollectors, argValue, launchBrowser } from "./browser.mjs";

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

const readState = () =>
  page.evaluate(() => {
    const api = window.mc;
    const s = api.streamingStats();
    const r = { ...api.renderer.stats };
    return {
      time: performance.now(),
      position: s.position,
      camera: { x: api.camera.position.x, y: api.camera.position.y, z: api.camera.position.z, yaw: api.camera.yaw, pitch: api.camera.pitch },
      stats: r,
      streaming: s,
      pointerLocked: api.pointerLocked(),
      f3: document.getElementById("f3-overlay")?.textContent ?? "",
    };
  });

try {
  await page.goto(`${baseUrl}/?ui=f3&time=day`, { waitUntil: "load" });
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0 && api.renderer.stats.sections > 20 && api.renderer.stats.frames > 30;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(800);

  // Pointer lock / mouse look / Esc release
  await page.mouse.click(640, 360);
  await page.waitForTimeout(250);
  let lockedAfterClick = await page.evaluate(() => window.mc.pointerLocked());
  let mouseLook = { locked: lockedAfterClick, yawDelta: 0, pitchDelta: 0, releasedByEscape: false };
  if (lockedAfterClick) {
    const before = await page.evaluate(() => ({ yaw: window.mc.camera.yaw, pitch: window.mc.camera.pitch }));
    for (let i = 0; i < 5; i++) await page.mouse.move(680 + i * 20, 360 + i * 4);
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => ({ yaw: window.mc.camera.yaw, pitch: window.mc.camera.pitch }));
    mouseLook.yawDelta = Number((after.yaw - before.yaw).toFixed(3));
    mouseLook.pitchDelta = Number((after.pitch - before.pitch).toFixed(3));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const lockedAfterEsc = await page.evaluate(() => window.mc.pointerLocked());
    mouseLook.releasedByEscape = !lockedAfterEsc;
    if (!mouseLook.releasedByEscape) await page.evaluate(() => window.mc.releasePointerLock());
  }

  // WASD / sprint / vertical browser controls
  await page.evaluate(() => window.mc.setPose(8, 120, 8, 0, 0));
  await page.waitForTimeout(250);
  const controlTests = [];
  const measureMove = async (keys, ms) => {
    const start = await readState();
    for (const k of keys) await page.keyboard.down(k);
    await page.waitForTimeout(ms);
    for (const k of keys) await page.keyboard.up(k);
    await page.waitForTimeout(120);
    const end = await readState();
    return {
      keys,
      ms,
      dx: Number((end.position.x - start.position.x).toFixed(3)),
      dy: Number((end.position.y - start.position.y).toFixed(3)),
      dz: Number((end.position.z - start.position.z).toFixed(3)),
      horizontal: Number(Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z).toFixed(3)),
      elapsedSec: Number(((end.time - start.time) / 1000).toFixed(3)),
    };
  };
  controlTests.push(await measureMove(["w"], 1000));
  controlTests.push(await measureMove(["Control", "w"], 1000));
  controlTests.push(await measureMove(["Space"], 500));
  controlTests.push(await measureMove(["Shift"], 500));
  const normalTest = controlTests[0];
  const sprintTest = controlTests[1];
  const upTest = controlTests[2];
  const downTest = controlTests[3];
  if (!(normalTest.horizontal > 4)) fail(`W 普通飞行位移过小: ${normalTest.horizontal}`);
  if (!(sprintTest.horizontal > normalTest.horizontal * 1.8)) {
    fail(`冲刺未显著快于普通飞行: normal=${normalTest.horizontal} sprint=${sprintTest.horizontal}`);
  }
  if (!(upTest.dy > 2)) fail(`Space 未上升: dy=${upTest.dy}`);
  if (!(downTest.dy < -2)) fail(`Shift 未下降: dy=${downTest.dy}`);

  // 30 second real browser flight
  await page.evaluate(() => window.mc.setPose(8, 93, 8, 35, 0));
  await page.waitForFunction(
    () => {
      const api = window.mc;
      if (!api) return false;
      const s = api.streamingStats();
      return s.meshQueue === 0 && s.pendingChunkGen === 0;
    },
    { timeout: 15000 },
  );
  await page.waitForTimeout(900);
  await page.keyboard.down("w");
  const start = await readState();
  const nodeStart = Date.now();
  let maxP95Ms = 0;
  let maxQueue = 0;
  let maxLoadedChunks = 0;
  let minFps = Number.POSITIVE_INFINITY;
  let allFinite = true;
  let minY = start.position.y;
  let samples = 0;
  let lastSample = start;
  while (Date.now() - nodeStart < 30200) {
    await page.waitForTimeout(500);
    const sample = await readState();
    lastSample = sample;
    samples++;
    if (sample.stats.p95Ms > maxP95Ms) maxP95Ms = sample.stats.p95Ms;
    if (sample.streaming.meshQueue > maxQueue) maxQueue = sample.streaming.meshQueue;
    if (sample.streaming.loadedChunks > maxLoadedChunks) maxLoadedChunks = sample.streaming.loadedChunks;
    if (sample.stats.fps < minFps) minFps = sample.stats.fps;
    if (!Number.isFinite(sample.position.x) || !Number.isFinite(sample.position.y) || !Number.isFinite(sample.position.z)) {
      allFinite = false;
    }
    if (sample.position.y < minY) minY = sample.position.y;
  }
  await page.keyboard.up("w");
  const endWall = Date.now();
  await page.waitForTimeout(250);
  const end = await readState();
  const elapsedSec = (endWall - nodeStart) / 1000;
  const displacement = Math.hypot(end.position.x - start.position.x, end.position.z - start.position.z);
  const f3CoordMatch = (() => {
    const match = /F3\s+x\s+(-?[0-9.]+)\s+y\s+(-?[0-9.]+)\s+z\s+(-?[0-9.]+)/.exec(end.f3);
    if (!match) return false;
    return (
      Math.abs(Number(match[1]) - end.camera.x) < 0.2 &&
      Math.abs(Number(match[2]) - end.camera.y) < 0.2 &&
      Math.abs(Number(match[3]) - end.camera.z) < 0.2
    );
  })();
  await page.screenshot({ path: `${evidenceDir}/P2-028-flight.png` });
  const result = {
    renderEnv,
    renderer,
    glVersion,
    pointerLock: mouseLook,
    controls: controlTests,
    flight: {
      durationSec: Number(elapsedSec.toFixed(2)),
      samples,
      displacement: Number(displacement.toFixed(2)),
      startPos: start.position,
      endPos: end.position,
      allFinite,
      minY: Number(minY.toFixed(3)),
      maxP95Ms: Number(maxP95Ms.toFixed(3)),
      p95LimitMs: 16.7,
      minFps: Number((Number.isFinite(minFps) ? minFps : 0).toFixed(2)),
      maxQueue,
      maxLoadedChunks,
      f3CoordMatch,
      f3: end.f3,
    },
    errors: { page: errors, renderer: end.stats.errors },
    pass: false,
  };
  if (!allFinite) fail("飞行坐标出现非有限值");
  if (minY < -64) fail(`飞行低于 y=-64: ${minY}`);
  if (displacement < 360) fail(`30s 飞行位移 ${displacement.toFixed(2)} < 360`);
  if (renderEnv === "gpu" && maxP95Ms >= 16.7) fail(`GPU 帧时间 p95 最大 ${maxP95Ms}ms ≥ 16.7ms`);
  if (errors.length > 0) fail(`页面错误: ${errors.join("; ")}`);
  if (end.stats.errors !== 0) fail(`renderer errors=${end.stats.errors}`);
  if (!f3CoordMatch) fail("F3 坐标与相机位置不同步");
  result.pass = !failed;
  writeFileSync(`${evidenceDir}/P2-028-flight.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  console.log(
    `FLIGHT 028 CHECK ${result.pass ? "PASS" : "FAIL"} renderEnv=${renderEnv} displacement=${displacement.toFixed(1)} p95=${maxP95Ms.toFixed(2)}ms minFps=${result.flight.minFps} pointerLock=${lockedAfterClick}`,
  );
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
