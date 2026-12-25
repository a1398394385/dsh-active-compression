#!/usr/bin/env node
// P2-029 调试视图 E2E：运行时光照/法线/线框/区块边界 4 开关真实改变画面与非法模式回退。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
mkdirSync('docs/evidence/p2', { recursive: true });
function comparePng(aBuf, bBuf, threshold = 8) {
  const a = PNG.sync.read(aBuf); const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) return { diffPct: 100, width: 0, height: 0 };
  let diff = 0; const total = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > threshold || Math.abs(a.data[i + 1] - b.data[i + 1]) > threshold || Math.abs(a.data[i + 2] - b.data[i + 2]) > threshold) diff++;
  }
  return { diffPct: diff / total * 100, width: a.width, height: a.height };
}
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
await page.goto(baseUrl + '?parity=1&preload=1&view=8&seed=42&cam=0', { waitUntil: 'load', timeout: 30000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
await page.waitForTimeout(220);
const initial = await page.evaluate(() => ({ debugMode: window.mc.debugMode(), borders: window.mc.renderer.chunkBorders(), stats: window.mc.stats() }));
const first = await page.screenshot({ type: 'png' });
await page.waitForTimeout(220);
const second = await page.screenshot({ type: 'png' });
writeFileSync('docs/evidence/p2/p2-029-default.png', first);
const deterministicDiff = comparePng(first, second, 8);
const checks = {};
for (const mode of ['light', 'normal', 'wireframe']) {
  await page.evaluate((value) => { window.mc.setChunkBorders(false); window.mc.setDebugMode(value); }, mode);
  await page.waitForTimeout(180);
  const state = await page.evaluate(() => ({ debugMode: window.mc.debugMode(), stats: window.mc.stats() }));
  const shot = await page.screenshot({ type: 'png' });
  const file = join('docs/evidence/p2', `p2-029-${mode}.png`);
  writeFileSync(file, shot);
  const diff = comparePng(first, shot, 8);
  checks[mode] = { screenshot: file, diffPct: +diff.diffPct.toFixed(4), debugMode: state.debugMode, stats: { drawCalls: state.stats.drawCalls, quads: state.stats.quads, triangles: state.stats.triangles } };
  console.log(`mode ${mode}: diff=${diff.diffPct.toFixed(4)}% state=${state.debugMode}`);
}
await page.evaluate(() => { window.mc.setDebugMode('off'); window.mc.setChunkBorders(true); });
await page.waitForTimeout(180);
const borderState = await page.evaluate(() => ({ debugMode: window.mc.debugMode(), borders: window.mc.renderer.chunkBorders() }));
const borderShot = await page.screenshot({ type: 'png' });
writeFileSync('docs/evidence/p2/p2-029-borders.png', borderShot);
const borderDiff = comparePng(first, borderShot, 8);
checks.borders = { screenshot: 'docs/evidence/p2/p2-029-borders.png', diffPct: +borderDiff.diffPct.toFixed(4), debugMode: borderState.debugMode, borders: borderState.borders };
console.log(`borders: diff=${borderDiff.diffPct.toFixed(4)}% enabled=${borderState.borders}`);
await page.evaluate(() => { window.mc.setChunkBorders(false); window.mc.setDebugMode('invalid-mode'); });
await page.waitForTimeout(150);
const invalidState = await page.evaluate(() => ({ debugMode: window.mc.debugMode(), borders: window.mc.renderer.chunkBorders() }));
const invalidShot = await page.screenshot({ type: 'png' });
const invalidDiff = comparePng(first, invalidShot, 8);
await browser.close();
const switchesOk = checks.light.debugMode === 'light' && checks.normal.debugMode === 'normal' && checks.wireframe.debugMode === 'wireframe' && checks.borders.borders === true && checks.borders.debugMode === 'off';
const allChanged = [checks.light.diffPct, checks.normal.diffPct, checks.wireframe.diffPct, checks.borders.diffPct].every((value) => value > 1.0);
const invalidFallback = invalidState.debugMode === 'off' && invalidState.borders === false && invalidDiff.diffPct < 0.01;
const deterministicOk = deterministicDiff.diffPct < 0.5;
const pass = switchesOk && allChanged && invalidFallback && deterministicOk && initial.debugMode === 'off' && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/debug-views.mjs', renderEnv, renderer, glVersion,
  initial, deterministicDiffPct: +deterministicDiff.diffPct.toFixed(4), deterministicOk,
  modes: checks, switchesOk, allChanged, invalidMode: { state: invalidState, diffVsDefaultPct: +invalidDiff.diffPct.toFixed(4), fallbackOk: invalidFallback },
  wireframe: { edges: 12, floats: 72, mode: 'shader grid + independent chunk border overlay' },
  pageErrors, consoleErrors, pass,
};
writeFileSync(join('docs/perf', 'P2-029-debug-views.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ deterministicDiffPct: report.deterministicDiffPct, diffs: Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, v.diffPct])), switchesOk, allChanged, invalidFallback, deterministicOk, pass }));
if (!pass) { console.error('DEBUG VIEWS FAIL'); process.exit(1); }
console.log('DEBUG VIEWS PASS');
