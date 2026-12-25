#!/usr/bin/env node
// P2-025 三通道渲染浏览器证据：不透明/alpha-test/半透明（水与玻璃）截图与同构建复跑。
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
async function loadView(index) {
  const query = `?parity=1&showcase=1&greedy=1&ao=1&smooth=1&cam=${index}`;
  await page.goto(baseUrl + query, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.waitForTimeout(180);
  const info = await page.evaluate(() => ({
    camera: window.mc.camera(), totals: window.mc.quadTotals(), stats: window.mc.stats(), sky: window.mc.skyInfo().sky,
  }));
  const shot = await page.screenshot({ type: 'png' });
  const png = PNG.sync.read(shot);
  if (png.width < 1280 || png.height < 720) throw new Error(`截图分辨率不足: ${png.width}x${png.height}`);
  return { shot, info };
}
const views = [];
for (const [index, name, file] of [[0, 'glass', 'docs/evidence/p2/p2-025-glass.png'], [1, 'underwater', 'docs/evidence/p2/p2-025-underwater.png']]) {
  const first = await loadView(index);
  const second = await loadView(index);
  writeFileSync(file, first.shot);
  const diff = comparePng(first.shot, second.shot, 8);
  views.push({ index, name, screenshot: file, diffPct: +diff.diffPct.toFixed(4), resolution: `${diff.width}x${diff.height}`, camera: first.info.camera, totals: first.info.totals, stats: { drawCalls: first.info.stats.drawCalls, quads: first.info.stats.quads, triangles: first.info.stats.triangles, errors: first.info.stats.errors } });
  console.log(`${name}: diff=${diff.diffPct.toFixed(4)}% totals=${JSON.stringify(first.info.totals)}`);
}
await browser.close();
const totals = views[1].totals;
const channelsOk = totals.opaque > 0 && totals.alpha > 0 && totals.semi > 0;
const maxDiffPct = views.reduce((max, view) => Math.max(max, view.diffPct), 0);
const pass = channelsOk && maxDiffPct < 0.5 && views.every((view) => view.resolution === '1280x720' && view.stats.errors === 0) && pageErrors.length === 0 && consoleErrors.length === 0;
const report = {
  generatedBy: 'tools/three-channel.mjs', renderEnv, renderer, glVersion,
  channels: totals, channelSemantics: { opaque: '不透明/alpha-test 关闭混合', cutout: 'alpha-test discard (树叶/草)', semi: '水/玻璃半透明 + 距离由远及近排序' },
  fluidAnimation: { water: { frames: 32, frameMs: 100 }, lava: { frames: 20, frameMs: 150 }, modulo: 'floor(time/frameMs) % frames' },
  views, maxRerunDiffPct: +maxDiffPct.toFixed(4), pass, pageErrors, consoleErrors,
};
writeFileSync(join('docs/perf', 'P2-025-three-channel.json'), JSON.stringify(report, null, 2) + '\n');
if (!pass) { console.error('THREE CHANNEL FAIL'); process.exit(1); }
console.log(`THREE CHANNEL PASS channels=${JSON.stringify(totals)} rerunDiff=${maxDiffPct.toFixed(4)}%`);
