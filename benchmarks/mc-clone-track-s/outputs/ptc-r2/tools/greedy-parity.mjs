#!/usr/bin/env node
// Greedy vs Plain 同机位视觉等价工具：真实浏览器 6 机位成对截图并输出机读报告。
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
const evidenceDir = 'docs/evidence/p2/parity';
mkdirSync(evidenceDir, { recursive: true });

function comparePng(aBuf, bBuf, threshold = 8) {
  const a = PNG.sync.read(aBuf); const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) return { diffPct: 100, strictDiffPct: 100, width: a.width, height: a.height };
  let diff = 0; let strict = 0; const total = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    const dr = Math.abs(a.data[i] - b.data[i]); const dg = Math.abs(a.data[i + 1] - b.data[i + 1]); const db = Math.abs(a.data[i + 2] - b.data[i + 2]);
    const max = Math.max(dr, dg, db);
    if (max > threshold) diff++;
    if (max > 0) strict++;
  }
  return { diffPct: diff / total * 100, strictDiffPct: strict / total * 100, width: a.width, height: a.height };
}

const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
const cameras = [];
const screenshotPaths = [];
let greedyTotal = 0; let plainTotal = 0;

async function capture(index, greedy) {
  const query = `?parity=1&greedy=${greedy ? 1 : 0}&smooth=1&ao=1&cam=${index}&seed=42`;
  await page.goto(baseUrl + query, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForTimeout(180);
  const info = await page.evaluate(() => ({
    camera: window.mc.camera(), totals: window.mc.quadTotals(), stats: window.mc.stats(), frames: window.mc.frames(), seed: window.mc.seed,
  }));
  const shot = await page.screenshot({ type: 'png' });
  const png = PNG.sync.read(shot);
  if (png.width < 1280 || png.height < 720) throw new Error(`截图分辨率不足: ${png.width}x${png.height}`);
  const mode = greedy ? 'greedy' : 'plain';
  const filename = `${mode}-${index}-${info.camera.name}.png`;
  const filePath = join(evidenceDir, filename);
  writeFileSync(filePath, shot);
  return { ...info, screenshot: filePath, buffer: shot, stats: info.stats };
}

for (let i = 0; i < 6; i++) {
  const greedyResult = await capture(i, true);
  const plainResult = await capture(i, false);
  const diff = comparePng(greedyResult.buffer, plainResult.buffer, 8);
  const strict = comparePng(greedyResult.buffer, plainResult.buffer, 0);
  if (i === 0) { greedyTotal = greedyResult.totals.total; plainTotal = plainResult.totals.total; }
  screenshotPaths.push(greedyResult.screenshot, plainResult.screenshot);
  cameras.push({
    index: i,
    name: greedyResult.camera.name,
    position: { x: greedyResult.camera.x, y: greedyResult.camera.y, z: greedyResult.camera.z },
    target: { x: greedyResult.camera.targetX, y: greedyResult.camera.targetY, z: greedyResult.camera.targetZ },
    greedyScreenshot: greedyResult.screenshot,
    plainScreenshot: plainResult.screenshot,
    diffPct: +diff.diffPct.toFixed(4),
    strictDiffPct: +strict.diffPct.toFixed(4),
    resolution: `${diff.width}x${diff.height}`,
    greedyQuads: greedyResult.totals.total,
    plainQuads: plainResult.totals.total,
    greedyVisible: { drawCalls: greedyResult.stats.drawCalls, quads: greedyResult.stats.quads, triangles: greedyResult.stats.triangles },
    plainVisible: { drawCalls: plainResult.stats.drawCalls, quads: plainResult.stats.quads, triangles: plainResult.stats.triangles },
  });
  console.log(`cam ${i} ${greedyResult.camera.name}: diff=${diff.diffPct.toFixed(4)}% strict=${strict.diffPct.toFixed(4)}% greedyQ=${greedyResult.totals.total} plainQ=${plainResult.totals.total} size=${diff.width}x${diff.height}`);
}
await browser.close();
const maxDiffPct = cameras.reduce((max, cam) => Math.max(max, cam.diffPct), 0);
const maxStrictDiffPct = cameras.reduce((max, cam) => Math.max(max, cam.strictDiffPct), 0);
const pass = maxDiffPct <= 1.0 && greedyTotal < plainTotal && cameras.length === 6 && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/greedy-parity.mjs',
  seed: 42,
  renderEnv, renderer, glVersion,
  iterations: 6,
  cameras,
  screenshots: screenshotPaths,
  maxDiffPct: +maxDiffPct.toFixed(4),
  maxStrictDiffPct: +maxStrictDiffPct.toFixed(4),
  diffThreshold: 8,
  thresholdPct: 1.0,
  targetPct: 0.5,
  greedyQuads: greedyTotal,
  plainQuads: plainTotal,
  reductionPct: +((1 - greedyTotal / Math.max(1, plainTotal)) * 100).toFixed(2),
  pageErrors, consoleErrors,
  pass,
};
mkdirSync('docs/perf', { recursive: true });
writeFileSync(join('docs/perf', 'P2-022-greedy-parity.json'), JSON.stringify(report, null, 2) + '\n');
const mdPath = join('docs/perf', 'P2.md');
const section = [
  '<!-- P2-022:START -->',
  '## P2-022 贪心合并同机位 Greedy vs Plain 视觉等价',
  '',
  `- 真实浏览器（${renderEnv} / ${renderer}），seed=42，6 机位成对截图（≥1280×720），每对截图均已落盘 docs/evidence/p2/parity/`, 
  `- maxDiffPct=${maxDiffPct.toFixed(4)}%（阈值 ≤1.0%，目标 <0.5%；严格逐像素 maxStrictDiffPct=${maxStrictDiffPct.toFixed(4)}%），逐机位差异：[${cameras.map((c) => c.diffPct.toFixed(4) + '%').join(', ')}]`, 
  `- 面数：plain=${plainTotal} → greedy=${greedyTotal}（下降 ${(100 * (1 - greedyTotal / Math.max(1, plainTotal))).toFixed(2)}%，greedyQuads < plainQuads）`, 
  `- 判据：pass=${pass}；机读报告 docs/perf/P2-022-greedy-parity.json`, 
  '<!-- P2-022:END -->',
].join('\n');
if (existsSync(mdPath)) {
  let existing = readFileSync(mdPath, 'utf8');
  if (existing.includes('<!-- P2-022:START -->')) existing = existing.replace(/<!-- P2-022:START -->[\s\S]*?<!-- P2-022:END -->/, section);
  else existing += (existing.endsWith('\n') ? '\n' : '\n\n') + section + '\n';
  writeFileSync(mdPath, existing);
} else writeFileSync(mdPath, '# P2 性能与视觉基线\n\n' + section + '\n');
if (!pass) { console.error('PARITY FAIL: ' + JSON.stringify({ maxDiffPct, greedyTotal, plainTotal, pageErrors, consoleErrors })); process.exit(1); }
console.log(`PARITY PASS maxDiffPct=${maxDiffPct.toFixed(4)}% greedyQuads=${greedyTotal} plainQuads=${plainTotal}`);
