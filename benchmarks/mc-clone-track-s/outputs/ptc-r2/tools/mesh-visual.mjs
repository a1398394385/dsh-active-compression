#!/usr/bin/env node
// P2-023 浏览器视觉证据：AO 凹角变暗对比、?smooth=0 回退与 6 场景同构建视觉回归。
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
mkdirSync('docs/evidence/p2/scenes', { recursive: true });
mkdirSync('docs/screenshots/baseline', { recursive: true });

function comparePng(aBuf, bBuf, threshold = 8) {
  const a = PNG.sync.read(aBuf); const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) return { diffPct: 100, width: 0, height: 0, colors: 0 };
  let diff = 0; const total = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > threshold || Math.abs(a.data[i + 1] - b.data[i + 1]) > threshold || Math.abs(a.data[i + 2] - b.data[i + 2]) > threshold) diff++;
  }
  return { diffPct: diff / total * 100, width: a.width, height: a.height };
}
function luminance(data, i) { return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; }
function distinctColors(buf) {
  const png = PNG.sync.read(buf); const colors = new Set();
  for (let i = 0; i < png.data.length; i += 4 * 97) colors.add(`${png.data[i]},${png.data[i + 1]},${png.data[i + 2]}`);
  return colors.size;
}

const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

async function load(cam, options = {}) {
  const ao = options.ao === false ? 0 : 1; const smooth = options.smooth === false ? 0 : 1;
  const query = `?parity=1&greedy=1&ao=${ao}&smooth=${smooth}&cam=${cam}&seed=42`;
  await page.goto(baseUrl + query, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForTimeout(150);
  const info = await page.evaluate(() => ({ camera: window.mc.camera(), totals: window.mc.quadTotals(), stats: window.mc.stats() }));
  const shot = await page.screenshot({ type: 'png' });
  const png = PNG.sync.read(shot);
  if (png.width < 1280 || png.height < 720) throw new Error(`截图分辨率不足: ${png.width}x${png.height}`);
  return { shot, buffer: shot, info };
}

// 1) AO 开/关对比（cam5 ao-corner）
const aoOn = await load(5);
const aoOff = await load(5, { ao: false });
writeFileSync('docs/evidence/p2/p2-023-ao-on.png', aoOn.shot);
writeFileSync('docs/evidence/p2/p2-023-ao-off.png', aoOff.shot);
const aoDiff = comparePng(aoOn.buffer, aoOff.buffer, 8);
const a = PNG.sync.read(aoOn.buffer); const b = PNG.sync.read(aoOff.buffer);
let darkened = 0; let brightened = 0; let lumOn = 0; let lumOff = 0;
for (let i = 0; i < a.data.length; i += 4) {
  const lo = luminance(a.data, i); const lf = luminance(b.data, i);
  lumOn += lo; lumOff += lf;
  if (lo < lf - 4) darkened++;
  if (lo > lf + 4) brightened++;
}
const pixels = a.width * a.height;
const aoMetrics = {
  diffPct: +aoDiff.diffPct.toFixed(4),
  darkenedPixels: darkened,
  darkenedPct: +(darkened / pixels * 100).toFixed(4),
  brightenedPixels: brightened,
  meanLumOn: +(lumOn / pixels).toFixed(3),
  meanLumOff: +(lumOff / pixels).toFixed(3),
  on: 'docs/evidence/p2/p2-023-ao-on.png',
  off: 'docs/evidence/p2/p2-023-ao-off.png',
  pass: darkened > 0 && aoDiff.diffPct > 0 && lumOn < lumOff,
};

// 2) smooth=0 回退按面统一光照可加载且画面发生变化
const smoothOn = await load(5);
const smoothOff = await load(5, { smooth: false });
writeFileSync('docs/evidence/p2/p2-023-smooth0.png', smoothOff.shot);
const smoothDiff = comparePng(smoothOn.buffer, smoothOff.buffer, 8);
const smoothMetrics = { diffPct: +smoothDiff.diffPct.toFixed(4), screenshot: 'docs/evidence/p2/p2-023-smooth0.png', pass: smoothDiff.diffPct > 0 };

// 3) 6 场景同构建复跑视觉回归（baseline 落盘 docs/screenshots/baseline）
const sceneNames = ['spawn-island', 'spawn-seed12345', 'cam-forest', 'canyon', 'third-person', 'ao-corner'];
const scenes = [];
for (let i = 0; i < 6; i++) {
  const first = await load(i);
  const second = await load(i);
  const name = sceneNames[i];
  const baselinePath = join('docs/screenshots/baseline', `${name}.png`);
  const rerunPath = join('docs/evidence/p2/scenes', `${name}.png`);
  writeFileSync(baselinePath, first.shot);
  writeFileSync(rerunPath, second.shot);
  const diff = comparePng(first.buffer, second.buffer, 8);
  scenes.push({
    index: i, name, baseline: baselinePath, rerun: rerunPath, diffPct: +diff.diffPct.toFixed(4),
    resolution: `${diff.width}x${diff.height}`, colors: distinctColors(first.buffer),
    camera: first.info.camera,
  });
  console.log(`scene ${i} ${name}: diff=${diff.diffPct.toFixed(4)}% colors=${distinctColors(first.buffer)}`);
}
await browser.close();
const maxDiffPct = scenes.reduce((max, scene) => Math.max(max, scene.diffPct), 0);
const allScenesValid = scenes.every((scene) => scene.resolution === '1280x720' && scene.colors >= 12 && scene.diffPct < 0.5);
const pass = maxDiffPct < 0.5 && allScenesValid && aoMetrics.pass && smoothMetrics.pass && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/mesh-visual.mjs', seed: 42, renderEnv, renderer, glVersion,
  ao: aoMetrics, smoothOff: smoothMetrics, scenes, maxDiffPct: +maxDiffPct.toFixed(4),
  pageErrors, consoleErrors, pass,
};
writeFileSync(join('docs/perf', 'P2-023-visual.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ao: aoMetrics, smoothOff: smoothMetrics, maxDiffPct: report.maxDiffPct, pass }));
if (!pass) { console.error('MESH VISUAL FAIL'); process.exit(1); }
console.log('MESH VISUAL PASS');