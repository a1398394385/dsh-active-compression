#!/usr/bin/env node
// 视觉回归：主页面确定性检查 + 6 固定种子/机位基线回归（同构建 <0.5%、跨构建 <2%，超阈退出码 1）。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}
const url = argValue('--url', 'http://127.0.0.1:4173/');
const terrainUrl = argValue('--terrain-url', new URL('index.html', url).toString());
const out = argValue('--out', '');
const thresholdOverride = process.argv.includes('--threshold') ? Number(argValue('--threshold', '0.5')) : null;
const updateBaseline = process.argv.includes('--update-baseline');
const baselineDir = 'docs/screenshots/baseline';
const comparisonDir = 'docs/evidence/p2/visual';
const manifestPath = join(baselineDir, 'manifest.json');
const reportPath = 'docs/perf/P2-030-visual.json';
mkdirSync(comparisonDir, { recursive: true });
mkdirSync(baselineDir, { recursive: true });
const sceneNames = ['spawn-island', 'spawn-seed12345', 'cam-forest', 'canyon', 'third-person', 'ao-corner'];

function comparePng(aBuf, bBuf, threshold = 8) {
  const a = PNG.sync.read(aBuf); const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) return { diffPct: 100, diff: 0, total: 1, width: a.width, height: a.height };
  let diff = 0; const total = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    const dr = Math.abs(a.data[i] - b.data[i]); const dg = Math.abs(a.data[i + 1] - b.data[i + 1]); const db = Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (dr > threshold || dg > threshold || db > threshold) diff++;
  }
  return { diffPct: diff / total * 100, diff, total, width: a.width, height: a.height };
}
function distinctColors(buf) {
  const png = PNG.sync.read(buf); const colors = new Set();
  for (let i = 0; i < png.data.length; i += 4 * 97) colors.add(`${png.data[i]},${png.data[i + 1]},${png.data[i + 2]}`);
  return colors.size;
}
function writeDiffImage(aBuf, bBuf, file) {
  const a = PNG.sync.read(aBuf); const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) return;
  const outPng = new PNG({ width: a.width, height: a.height });
  for (let i = 0; i < a.data.length; i += 4) {
    const changed = Math.abs(a.data[i] - b.data[i]) > 8 || Math.abs(a.data[i + 1] - b.data[i + 1]) > 8 || Math.abs(a.data[i + 2] - b.data[i + 2]) > 8;
    outPng.data[i] = changed ? 255 : Math.floor(a.data[i] * 0.25);
    outPng.data[i + 1] = changed ? 24 : Math.floor(a.data[i + 1] * 0.25);
    outPng.data[i + 2] = changed ? 24 : Math.floor(a.data[i + 2] * 0.25);
    outPng.data[i + 3] = 255;
  }
  writeFileSync(file, PNG.sync.write(outPng));
}
function buildStamp() {
  try {
    const entries = readdirSync('apps/game/dist/assets').sort();
    const fileList = readdirSync('apps/game/dist').sort().map((name) => `${name}:${existsSync(join('apps/game/dist', name)) && !name.endsWith('.map') ? name : ''}`).sort().join('|');
    return createHash('sha256').update(entries.join('|') + '::' + fileList).digest('hex').slice(0, 16);
  } catch { return 'unknown'; }
}

const failures = [];
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

// ---- 主页面确定性检查（兼容既有视觉验证口径） ----
const urlWithDiag = url.includes('?') ? `${url}&workers=4` : `${url}?workers=4`;
await page.goto(urlWithDiag, { waitUntil: 'load', timeout: 20000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
await page.waitForTimeout(1200);
const first = await page.screenshot({ type: 'png' });
await page.waitForTimeout(700);
const second = await page.screenshot({ type: 'png' });
const mainStats = await page.evaluate(() => ({ stats: window.mc.stats(), viewport: { width: window.innerWidth, height: window.innerHeight } }));
const mainDiff = comparePng(first, second);
const colors = distinctColors(first);
const firstPng = PNG.sync.read(first);
if (firstPng.width < 1280 || firstPng.height < 720) failures.push(`主页面分辨率不足: ${firstPng.width}x${firstPng.height}`);
if (mainDiff.diffPct >= 0.5) failures.push(`主页面两帧差异 ${mainDiff.diffPct.toFixed(4)}% >= 0.5%`);
if (colors < 12) failures.push(`主页面疑似空白 (colors=${colors})`);
if (mainStats.stats.errors !== 0) failures.push(`主页面 gl errors=${mainStats.stats.errors}`);
if (out) {
  mkdirSync(join(out, '..'), { recursive: true });
  writeFileSync(out, first);
  console.log(`screenshot=${out} bytes=${first.length}`);
}
console.log(`main renderEnv=${renderEnv} renderer=${renderer} glVersion=${glVersion}`);
console.log(`main resolution=${firstPng.width}x${firstPng.height} diffPct=${mainDiff.diffPct.toFixed(6)} colors=${colors} fps=${mainStats.stats.fps.toFixed(2)} drawCalls=${mainStats.stats.drawCalls} quads=${mainStats.stats.quads} glErrors=${mainStats.stats.errors}`);

// ---- 6 场景固定种子/相机基线回归 ----
const currentStamp = buildStamp();
const sceneResults = [];
let baselineManifest = null;
if (existsSync(manifestPath)) { try { baselineManifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { baselineManifest = null; } }
const sameBuild = Boolean(baselineManifest && baselineManifest.buildStamp === currentStamp && baselineManifest.renderEnv === renderEnv);
const thresholdPct = thresholdOverride !== null ? thresholdOverride : sameBuild ? 0.5 : 2.0;
const sceneStates = [];
for (let index = 0; index < 6; index++) {
  const query = `?parity=1&preload=1&seed=42&greedy=1&smooth=1&ao=1&cam=${index}`;
  await page.goto(terrainUrl + query, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForTimeout(160);
  const shot = await page.screenshot({ type: 'png' });
  sceneStates.push(shot);
  const name = sceneNames[index];
  const baselineFile = join(baselineDir, `${name}.png`);
  if (updateBaseline) {
    writeFileSync(baselineFile, shot);
    const png = PNG.sync.read(shot);
    sceneResults.push({ index, name, baseline: baselineFile, resolution: `${png.width}x${png.height}`, colors: distinctColors(shot), updated: true });
    continue;
  }
  if (!existsSync(baselineFile)) { failures.push(`缺少视觉基线: ${baselineFile}`); sceneResults.push({ index, name, baseline: baselineFile, pass: false, diffPct: 100 }); continue; }
  const baselineBuf = readFileSync(baselineFile);
  const diff = comparePng(shot, baselineBuf, 8);
  const rerunFile = join(comparisonDir, `${name}-rerun.png`);
  const diffFile = join(comparisonDir, `${name}-diff.png`);
  writeFileSync(rerunFile, shot);
  writeDiffImage(shot, baselineBuf, diffFile);
  const png = PNG.sync.read(shot);
  const sceneColors = distinctColors(shot);
  const scenePass = diff.diffPct < thresholdPct && png.width >= 1280 && png.height >= 720 && sceneColors >= 12;
  if (!scenePass) failures.push(`场景 ${name} 差异 ${diff.diffPct.toFixed(4)}% 超阈 ${thresholdPct}% 或分辨率/颜色不足 (${png.width}x${png.height}, colors=${sceneColors})`);
  sceneResults.push({ index, name, baseline: baselineFile, rerun: rerunFile, diffImage: diffFile, diffPct: +diff.diffPct.toFixed(4), resolution: `${png.width}x${png.height}`, colors: sceneColors, pass: scenePass });
  console.log(`scene ${index} ${name}: diff=${diff.diffPct.toFixed(4)}% threshold=${thresholdPct}% colors=${sceneColors} resolution=${png.width}x${png.height} pass=${scenePass}`);
}
if (updateBaseline) {
  const manifest = { generatedBy: 'tools/visual.mjs --update-baseline', renderEnv, renderer, glVersion, buildStamp: currentStamp, sceneNames, scenes: sceneNames.map((name) => join(baselineDir, `${name}.png`)) };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`baseline updated scenes=6 buildStamp=${currentStamp}`);
}
if (pageErrors.length > 0) failures.push(`pageErrors=${pageErrors.join('|')}`);
if (consoleErrors.length > 0) failures.push(`consoleErrors=${consoleErrors.join('|')}`);
const sceneMaxDiffPct = sceneResults.reduce((max, scene) => Math.max(max, scene.diffPct ?? 0), 0);
const allScenesOk = updateBaseline ? sceneResults.length === 6 : sceneResults.length === 6 && sceneResults.every((scene) => scene.pass === true);
const pass = failures.length === 0 && allScenesOk;
const report = {
  generatedBy: 'tools/visual.mjs', renderEnv, renderer, glVersion, buildStamp: currentStamp, sameBuild,
  thresholdPct, baselineManifestBuildStamp: baselineManifest?.buildStamp ?? null,
  mainCheck: { resolution: `${firstPng.width}x${firstPng.height}`, diffPct: +mainDiff.diffPct.toFixed(6), colors, fps: +mainStats.stats.fps.toFixed(2), drawCalls: mainStats.stats.drawCalls, quads: mainStats.stats.quads, glErrors: mainStats.stats.errors },
  scenes: sceneResults, sceneMaxDiffPct: +sceneMaxDiffPct.toFixed(4), comparisonDir, updateBaseline,
  pageErrors, consoleErrors, failures, pass,
};
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
await browser.close();
if (failures.length > 0) {
  console.error('VISUAL FAIL: ' + failures.join('; '));
  process.exit(1);
}
console.log('VISUAL PASS');