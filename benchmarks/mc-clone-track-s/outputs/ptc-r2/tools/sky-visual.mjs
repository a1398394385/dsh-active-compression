#!/usr/bin/env node
// P2-026 天空/太阳月亮/星空/雾浏览器证据：360° 24 帧地平线连续性与日夜/天气截图。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
mkdirSync('docs/evidence/p2/sky', { recursive: true });
function bandAverage(buf) {
  const png = PNG.sync.read(buf);
  let r = 0; let g = 0; let b = 0; let n = 0;
  const y0 = Math.floor(png.height * 0.22); const y1 = Math.floor(png.height * 0.44);
  for (let y = y0; y < y1; y += 2) for (let x = 0; x < png.width; x += 4) {
    const i = (y * png.width + x) * 4;
    r += png.data[i]; g += png.data[i + 1]; b += png.data[i + 2]; n++;
  }
  return [r / n, g / n, b / n];
}
function relDiff(a, b) {
  const mean = Math.max(1, (a[0] + a[1] + a[2] + b[0] + b[1] + b[2]) / 6);
  // 色相 + 亮度综合的相对差，避免仅比较单一通道漏掉色偏。
  const delta = (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
  return delta / mean * 100;
}
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
await page.goto(baseUrl + '?parity=1&preload=1&view=8&seed=42&time=6000&weather=clear', { waitUntil: 'load', timeout: 30000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
await page.waitForTimeout(160);
await page.evaluate(() => { window.mc.setCameraPose(40, 240, 40, 40, 240, 41); window.mc.setCameraAngles(0, -5); });
await page.waitForTimeout(120);
const frames = [];
let previous = null; let maxAdjacent = 0; const diffs = [];
for (let i = 0; i < 24; i++) {
  const yaw = i * 15;
  await page.evaluate((value) => { window.mc.setCameraAngles(value, -5); }, yaw);
  await page.waitForTimeout(90);
  const shot = await page.screenshot({ type: 'png' });
  const file = join('docs/evidence/p2/sky', `rot-${String(yaw).padStart(3, '0')}.png`);
  writeFileSync(file, shot);
  const average = bandAverage(shot);
  const diff = previous ? relDiff(previous, average) : 0;
  if (previous) { diffs.push(+diff.toFixed(4)); maxAdjacent = Math.max(maxAdjacent, diff); }
  previous = average;
  frames.push({ yaw, file, horizonRgb: average.map((v) => +v.toFixed(2)), adjacentDiffPct: +diff.toFixed(4) });
}
const rotationPass = maxAdjacent < 2.0;
const timeOfDay = {};
const timeShots = [];
for (const [name, ticks] of [['sunrise', 0], ['day', 6000], ['sunset', 12000], ['night', 18000]]) {
  await page.evaluate((value) => { window.mc.setTimeOfDay(value); window.mc.setWeather(0, 0); window.mc.setCameraAngles(45, -5); }, ticks);
  await page.waitForTimeout(140);
  const shot = await page.screenshot({ type: 'png' });
  const file = join('docs/evidence/p2', `p2-026-${name}.png`);
  writeFileSync(file, shot);
  const info = await page.evaluate(() => { const sky = window.mc.skyInfo(); return { colors: sky.sky.colors, sun: sky.sky.sunDirection, moon: sky.sky.moonDirection, sunVisible: sky.sky.sunVisible, moonVisible: sky.sky.moonVisible, starVisibility: sky.sky.starVisibility, fog: sky.fog, brightness: sky.brightness }; });
  timeOfDay[name] = { ticks, file, ...info }; timeShots.push(file);
}
await page.evaluate(() => { window.mc.setTimeOfDay(6000); window.mc.setCameraAngles(45, -5); });
const weather = {};
for (const [name, rain, thunder] of [['clear', 0, 0], ['rain', 0.9, 0], ['thunder', 1, 1]]) {
  await page.evaluate(([r, t]) => { window.mc.setWeather(r, t); }, [rain, thunder]);
  await page.waitForTimeout(140);
  const shot = await page.screenshot({ type: 'png' });
  const file = join('docs/evidence/p2', `p2-026-weather-${name}.png`);
  writeFileSync(file, shot);
  const info = await page.evaluate(() => ({ fog: window.mc.skyInfo().fog, sky: window.mc.skyInfo().sky }));
  weather[name] = { file, fog: info.fog, sky: info.sky }; timeShots.push(file);
}
await browser.close();
const fogPass = weather.rain.fog.end < weather.clear.fog.end && weather.thunder.fog.end < weather.rain.fog.end;
const colors = timeOfDay;
const distinctColors = new Set(Object.values(colors).map((entry) => JSON.stringify(entry.colors))).size === 4;
const brightnessOrder = colors.day.brightness > colors.sunrise.brightness && colors.day.brightness > colors.sunset.brightness && colors.sunrise.brightness > colors.night.brightness && colors.sunset.brightness > colors.night.brightness;
const pass = rotationPass && fogPass && distinctColors && brightnessOrder && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/sky-visual.mjs', renderEnv, renderer, glVersion,
  rotation: { frames: frames.length, stepDeg: 15, maxAdjacentHorizonDiffPct: +maxAdjacent.toFixed(4), thresholdPct: 2.0, pass: rotationPass, diffs, frames },
  timeOfDay, colors: timeOfDay, screenshots: timeShots,
  weather: { clear: weather.clear, rain: weather.rain, thunder: weather.thunder, pass: fogPass },
  pageErrors, consoleErrors, pass,
};
writeFileSync(join('docs/perf', 'P2-026-sky.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ maxAdjacentHorizonDiffPct: report.rotation.maxAdjacentHorizonDiffPct, rotationPass, fogPass, colorsOk: distinctColors && brightnessOrder, pass }));
if (!pass) { console.error('SKY VISUAL FAIL'); process.exit(1); }
console.log('SKY VISUAL PASS');
