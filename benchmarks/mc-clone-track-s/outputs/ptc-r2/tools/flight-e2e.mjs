#!/usr/bin/env node
// P2-028 飞行相机浏览器验证：WASD/Space/Shift/Ctrl、指针锁定与 30 秒连续飞行稳定性。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
mkdirSync('docs/evidence/p2', { recursive: true });
function percentile(values, p) { if (values.length === 0) return 0; const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]; }
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
await page.goto(baseUrl + '?terrain=1&view=3&radius=2&preload=1&seed=42&time=6000', { waitUntil: 'load', timeout: 30000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
await page.waitForTimeout(220);
// A2 指针锁定：点击画布请求 pointer lock，Esc 释放由浏览器默认行为处理
await page.click('#game', { position: { x: 640, y: 360 } });
await page.waitForTimeout(200);
const pointerLock = await page.evaluate(() => ({ locked: document.pointerLockElement === document.getElementById('game'), controllerLocked: window.mc.controller.pointerLocked }));
console.log(`pointerLock locked=${pointerLock.locked} controller=${pointerLock.controllerLocked}`);
await page.evaluate(() => { window.mc.controller.setPosition(8, 100, 8); window.mc.controller.setYawPitch(0, 0); });
await page.waitForTimeout(120);
// A1 1 秒 W 速度 ≈12；1 秒 Ctrl+W 冲刺速度 ≈36
async function measureKey(keys, ms) {
  const start = await page.evaluate(() => ({ x: window.mc.controller.x, z: window.mc.controller.z }));
  for (const key of keys) await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  for (const key of [...keys].reverse()) await page.keyboard.up(key);
  const end = await page.evaluate(() => ({ x: window.mc.controller.x, z: window.mc.controller.z }));
  return Math.hypot(end.x - start.x, end.z - start.z);
}
const walkMeters = await measureKey(['KeyW'], 1000);
const sprintMeters = await measureKey(['ControlLeft', 'KeyW'], 1000);
console.log(`speed W=${walkMeters.toFixed(2)} sprint=${sprintMeters.toFixed(2)}`);
// 竖直升降：Space 1s 约 +12，Shift 1s 约 -12（不撞地面）
const beforeUp = await page.evaluate(() => window.mc.controller.y);
await page.keyboard.down('Space'); await page.waitForTimeout(1000); await page.keyboard.up('Space');
const afterUp = await page.evaluate(() => window.mc.controller.y);
await page.keyboard.down('ShiftLeft'); await page.waitForTimeout(1000); await page.keyboard.up('ShiftLeft');
const afterDown = await page.evaluate(() => window.mc.controller.y);
console.log(`vertical up=${(afterUp - beforeUp).toFixed(2)} down=${(afterDown - afterUp).toFixed(2)}`);
// A3 连续 30 秒飞行（真实浏览器）
await page.evaluate(() => {
  window.mc.controller.setPosition(8, 120, 8); window.mc.controller.setYawPitch(0, 0);
  window.mc.manualStats.minY = Infinity; window.mc.manualStats.maxY = -Infinity; window.mc.manualStats.minClearance = Infinity; window.mc.manualStats.updates = 0;
  window.mc.frameTimes.length = 0; window.mc.workTimes.length = 0;
});
const start = await page.evaluate(() => ({ x: window.mc.controller.x, y: window.mc.controller.y, z: window.mc.controller.z, frames: window.mc.frames() }));
await page.keyboard.down('KeyW');
await page.waitForTimeout(30500);
await page.keyboard.up('KeyW');
await page.waitForTimeout(250);
const end = await page.evaluate(() => ({
  controller: { x: window.mc.controller.x, y: window.mc.controller.y, z: window.mc.controller.z, yaw: window.mc.controller.yaw, pitch: window.mc.controller.pitch },
  stats: window.mc.stats(), manualStats: window.mc.manualStats, frameTimes: [...window.mc.frameTimes], workTimes: [...window.mc.workTimes], frames: window.mc.frames(),
  pointerLocked: window.mc.controller.pointerLocked,
}));
await page.screenshot({ path: 'docs/evidence/p2/p2-028-flight.png', type: 'png' });
await browser.close();
const displacement = Math.hypot(end.controller.x - start.x, end.controller.z - start.z);
const rafP95 = percentile(end.frameTimes, 0.95); const workP95 = percentile(end.workTimes, 0.95);
const finite = [end.controller.x, end.controller.y, end.controller.z, end.controller.yaw, end.controller.pitch].every((v) => Number.isFinite(v)) && end.manualStats.minClearance > -1e-6 && end.manualStats.minY >= -64;
const speedOk = walkMeters > 10 && walkMeters < 14 && sprintMeters > 32 && sprintMeters < 40 && (afterUp - beforeUp) > 9 && (afterDown - afterUp) < -9;
const flightOk = displacement >= 360 && end.manualStats.updates > 100;
const perfOk = renderEnv === 'gpu' ? workP95 < 16.7 : true;
const pass = speedOk && flightOk && finite && perfOk && end.stats.errors === 0 && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/flight-e2e.mjs', renderEnv, renderer, glVersion,
  pointerLock,
  speeds: { walkMeters: +walkMeters.toFixed(3), sprintMeters: +sprintMeters.toFixed(3), verticalUp: +(afterUp - beforeUp).toFixed(3), verticalDown: +(afterDown - afterUp).toFixed(3), pass: speedOk },
  flight30s: { elapsedMs: 30500, displacement: +displacement.toFixed(2), start, endPosition: end.controller, minY: end.manualStats.minY, maxY: end.manualStats.maxY, minGroundClearance: end.manualStats.minClearance, updates: end.manualStats.updates, frames: end.frames - start.frames, rafP95Ms: +rafP95.toFixed(3), workP95Ms: +workP95.toFixed(3), fps: +end.stats.fps.toFixed(2), pass: flightOk && finite && perfOk },
  screenshot: 'docs/evidence/p2/p2-028-flight.png', errors: end.stats.errors, pageErrors, consoleErrors, pass,
};
writeFileSync(join('docs/perf', 'P2-028-flight.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ pointerLock, speeds: report.speeds, flight30s: report.flight30s, pass }));
if (!pass) { console.error('FLIGHT E2E FAIL'); process.exit(1); }
console.log('FLIGHT E2E PASS');
