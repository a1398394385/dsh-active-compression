#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';
process.env.HTTP_PROXY = '';
process.env.HTTPS_PROXY = '';

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';

const lines = [];
function log(message) { lines.push(message); console.log(message); }
const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&seed=12345`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1200);
  // 指针锁定：真实点击 canvas 触发 requestPointerLock
  await page.mouse.click(640, 360);
  await page.waitForTimeout(300);
  const lockState = await page.evaluate(() => ({
    pointerLockElement: document.pointerLockElement?.id ?? null,
    pointerLocked: window.mc.pointerLocked(),
  }));
  log(`pointerLock=${JSON.stringify(lockState)}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const unlocked = await page.evaluate(() => ({ pointerLockElement: document.pointerLockElement?.id ?? null, pointerLocked: window.mc.pointerLocked() }));
  log(`afterEscape=${JSON.stringify(unlocked)}`);
  // 鼠标视角快速检查（真实 mousemove 事件在未锁定时不改变；纯逻辑由单测覆盖）
  const beforePos = await page.evaluate(() => window.mc.playerState());
  await page.evaluate(() => {
    window.mc.setCamera(0.5, window.mc.world.generator.heightAt(0, 0) + 12, 0.5, 0, 0);
    window.mc.setFly(true);
    window.mc.setKey('KeyW', true);
  });
  const startTime = Date.now();
  const samples = [];
  let maxP95 = 0;
  let validSamples = 0;
  while (Date.now() - startTime < 30000) {
    await page.waitForTimeout(500);
    const sample = await page.evaluate(() => {
      const pos = window.mc.playerState();
      const stats = window.mc.stats().renderer;
      return { pos, p95: stats.p95Ms, fps: stats.fps, frameMs: stats.frameMs };
    });
    samples.push({
      t: Date.now() - startTime,
      x: sample.pos.x,
      y: sample.pos.y,
      z: sample.pos.z,
      p95: sample.p95,
      fps: sample.fps,
      frameMs: sample.frameMs,
    });
    if (sample.pos.x === sample.pos.x && sample.pos.y === sample.pos.y && sample.pos.z === sample.pos.z && Number.isFinite(sample.pos.y) && sample.pos.y >= -64 && sample.pos.y <= 320) validSamples++;
    if (samples.length > 4 && sample.p95 > maxP95) maxP95 = sample.p95;
  }
  const endTime = Date.now();
  const endPos = await page.evaluate(() => {
    const pos = window.mc.playerState();
    window.mc.setKey('KeyW', false);
    window.mc.setFly(false);
    return pos;
  });
  const finalStats = await page.evaluate(() => window.mc.stats().renderer);
  const moved = Math.hypot(endPos.x - beforePos.x, endPos.z - beforePos.z);
  const flightSeconds = (endTime - startTime) / 1000;
  await page.screenshot({ path: 'docs/evidence/p2/p2-028-flight.png', type: 'png' });
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const gpu = browserHandle.renderEnv === 'gpu';
  const p95Ok = gpu ? Math.max(finalStats.p95Ms, maxP95) < 16.7 : finalStats.frameMs < 500;
  const pass =
    moved >= 360 &&
    flightSeconds >= 29.5 &&
    validSamples === samples.length &&
    endPos.y >= -64 &&
    Number.isFinite(endPos.x) &&
    Number.isFinite(endPos.z) &&
    p95Ok &&
    errors.length === 0 &&
    lockState.pointerLocked &&
    !unlocked.pointerLocked &&
    (gpu ? finalStats.fps >= 59.5 : true);
  log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  log(`flight seconds=${flightSeconds.toFixed(1)} start=(${beforePos.x.toFixed(2)},${beforePos.y.toFixed(2)},${beforePos.z.toFixed(2)}) end=(${endPos.x.toFixed(2)},${endPos.y.toFixed(2)},${endPos.z.toFixed(2)}) moved=${moved.toFixed(2)}`);
  log(`validSamples=${validSamples}/${samples.length} finalFps=${finalStats.fps.toFixed(1)} finalP95=${finalStats.p95Ms.toFixed(2)} maxSampleP95=${maxP95.toFixed(2)} frameMs=${finalStats.frameMs.toFixed(2)}`);
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    pointerLock: lockState,
    afterEscape: unlocked,
    flight: {
      seconds: Number(flightSeconds.toFixed(2)),
      moved: Number(moved.toFixed(2)),
      speedBlocksPerSec: Number((moved / flightSeconds).toFixed(2)),
      start: beforePos,
      end: endPos,
      validSamples,
      sampleCount: samples.length,
      finalFps: Number(finalStats.fps.toFixed(2)),
      finalP95Ms: Number(finalStats.p95Ms.toFixed(3)),
      maxSampleP95Ms: Number(maxP95.toFixed(3)),
      finalFrameMs: Number(finalStats.frameMs.toFixed(3)),
    },
    samples,
    screenshot: 'docs/evidence/p2/p2-028-flight.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-028-flight.json', JSON.stringify(report, null, 2));
  log(pass ? 'FLIGHT28 PASS' : 'FLIGHT28 FAIL');
  if (!pass) exitCode = 1;
  await page.close();
} catch (error) {
  log(`FLIGHT28 ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-028-flight.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
