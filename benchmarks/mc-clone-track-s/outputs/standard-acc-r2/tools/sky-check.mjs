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
async function waitPlaying(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
async function capture(page, cam) {
  await page.evaluate(async ({ x, y, z, yaw, pitch }) => {
    window.mc.setCamera(x, y, z, yaw, pitch);
    window.mc.renderNow();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.mc.renderNow();
  }, cam);
  return page.screenshot({ type: 'png' });
}
async function bandMean(page, buffer, y0, y1) {
  return page.evaluate(async ({ src, y0, y1 }) => {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, y0, img.width, y1 - y0).data;
    let r = 0, g = 0, b = 0;
    const pixels = img.width * (y1 - y0);
    for (let i = 0; i < pixels; i++) {
      r += data[i * 4]; g += data[i * 4 + 1]; b += data[i * 4 + 2];
    }
    return { r: r / pixels, g: g / pixels, b: b / pixels, width: img.width, height: img.height };
  }, { src: `data:image/png;base64,${buffer.toString('base64')}`, y0, y1 });
}

const SERVER = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  mkdirSync('docs/evidence/p2/sky360', { recursive: true });
  browserHandle = await launchBrowser();
  const url = `${SERVER.url}/?diag=1&seed=12345`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await waitPlaying(page, url);
  const comparePage = await browserHandle.browser.newPage({ viewport: { width: 1280, height: 720 } });
  const camBase = await page.evaluate(() => ({
    x: 0.5,
    y: window.mc.world.generator.heightAt(0, 0) + 80,
    z: 0.5,
  }));
  const frames = [];
  const horizonColors = [];
  let maxAdjacentDiffPct = 0;
  for (let i = 0; i < 24; i++) {
    const yaw = i * 15;
    const buffer = await capture(page, { ...camBase, yaw, pitch: 0 });
    const path = `docs/evidence/p2/sky360/frame-${String(i).padStart(2, '0')}.png`;
    writeFileSync(path, buffer);
    const mean = await bandMean(comparePage, buffer, 320, 345);
    horizonColors.push({ yaw, r: Number(mean.r.toFixed(3)), g: Number(mean.g.toFixed(3)), b: Number(mean.b.toFixed(3)), width: mean.width, height: mean.height });
    if (i > 0) {
      const prev = horizonColors[i - 1];
      const diff = Math.max(Math.abs(mean.r - prev.r), Math.abs(mean.g - prev.g), Math.abs(mean.b - prev.b));
      const pct = (diff / 255) * 100;
      if (pct > maxAdjacentDiffPct) maxAdjacentDiffPct = pct;
    }
    frames.push({ yaw, screenshot: path, width: mean.width, height: mean.height });
  }
  log(`horizon band frames=${frames.length} maxAdjacentDiffPct=${maxAdjacentDiffPct.toFixed(4)}%`);
  // Sun / moon / stars visual frames
  await page.evaluate(() => window.mc.setDayFraction(0.12));
  const sunBuffer = await capture(page, { ...camBase, yaw: 246, pitch: -42 });
  writeFileSync('docs/evidence/p2/p2-026-sun.png', sunBuffer);
  await page.evaluate(() => window.mc.setDayFraction(0.62));
  const moonBuffer = await capture(page, { ...camBase, yaw: 66, pitch: -42 });
  writeFileSync('docs/evidence/p2/p2-026-moon.png', moonBuffer);
  const skyStates = await page.evaluate(() => {
    window.mc.setWeather('clear');
    const clear = { weather: window.mc.renderer.sky.weather, density: window.mc.renderer.sky.fogDensity, fogColor: window.mc.renderer.sky.fogColor, starsVisible: window.mc.renderer.sky.starsVisible, moonVisible: window.mc.renderer.sky.moonVisible };
    window.mc.setWeather('rain');
    const rain = { weather: window.mc.renderer.sky.weather, density: window.mc.renderer.sky.fogDensity };
    window.mc.setWeather('thunder');
    const thunder = { weather: window.mc.renderer.sky.weather, density: window.mc.renderer.sky.fogDensity };
    window.mc.setWeather('clear');
    return { clear, rain, thunder };
  });
  log(`skyStates=${JSON.stringify(skyStates)}`);
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  const pass =
    frames.length === 24 &&
    maxAdjacentDiffPct < 2 &&
    frames.every((f) => f.width === 1280 && f.height === 720) &&
    skyStates.clear.density < skyStates.rain.density &&
    skyStates.rain.density < skyStates.thunder.density &&
    browserHandle.renderEnv === 'gpu' &&
    errors.length === 0;
  const report = {
    pass,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    camera: camBase,
    horizonBand: [320, 345],
    maxAdjacentDiffPct: Number(maxAdjacentDiffPct.toFixed(4)),
    frames,
    horizonColors,
    skyStates,
    sunScreenshot: 'docs/evidence/p2/p2-026-sun.png',
    moonScreenshot: 'docs/evidence/p2/p2-026-moon.png',
    consoleErrors: errors,
  };
  writeFileSync('docs/evidence/p2/p2-026-sky.json', JSON.stringify(report, null, 2));
  log(pass ? 'SKY PASS' : 'SKY FAIL');
  if (!pass) exitCode = 1;
  await comparePage.close();
  await page.close();
} catch (error) {
  log(`SKY ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-026-sky.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await SERVER.close();
}
process.exitCode = exitCode;
