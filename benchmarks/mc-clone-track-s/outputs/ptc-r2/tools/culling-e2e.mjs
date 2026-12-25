#!/usr/bin/env node
// P2-027 视锥与距离剔除浏览器验证：抬头剔除、视距筛选与视距 8 性能/UV 内缩。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; }
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/terrain.html');
mkdirSync('docs/evidence/p2', { recursive: true });
function p95(values) { if (values.length === 0) return 0; const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]; }
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
async function load(url, timeout = 60000) {
  const started = Date.now();
  await page.goto(url, { waitUntil: 'load', timeout });
  await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout });
  return Date.now() - started;
}
// A1 视锥剔除：抬头看天前后对比
const readyMsA = await load(baseUrl + '?parity=1&preload=1&view=8&seed=42&cam=0');
await page.waitForTimeout(220);
const horizontal = await page.evaluate(() => ({ stats: window.mc.stats(), totals: window.mc.quadTotals() }));
await page.screenshot({ path: 'docs/evidence/p2/p2-027-horizontal.png', type: 'png' });
await page.evaluate(() => { window.mc.setCameraAngles(0, -80); });
await page.waitForTimeout(200);
const up = await page.evaluate(() => ({ stats: window.mc.stats() }));
await page.screenshot({ path: 'docs/evidence/p2/p2-027-up.png', type: 'png' });
const frustumOk = horizontal.stats.quads > 1000 && up.stats.quads < horizontal.stats.quads * 0.2 && up.stats.drawCalls < horizontal.stats.drawCalls * 0.5 && up.stats.sections < horizontal.stats.sections;
console.log(`frustum horizontal draw=${horizontal.stats.drawCalls} quads=${horizontal.stats.quads} sections=${horizontal.stats.sections}; up draw=${up.stats.drawCalls} quads=${up.stats.quads} sections=${up.stats.sections} ok=${frustumOk}`);
// A2 距离剔除：radius4 加载 81 区块但 view=2 仅提交 5×5 视距内区块
const readyMsDistance = await load(baseUrl + '?terrain=1&view=2&radius=4&preload=1&seed=42');
await page.waitForTimeout(200);
const distance = await page.evaluate(() => ({ stats: window.mc.stats(), loadedChunks: window.mc.chunks() }));
const distanceOk = distance.loadedChunks === 81 && distance.stats.culledByDistance > 0 && distance.stats.chunks <= 25 && distance.stats.sections > 0;
console.log(`distance loaded=${distance.loadedChunks} visibleChunks=${distance.stats.chunks} culled=${distance.stats.culledByDistance} ok=${distanceOk}`);
// A2/A3 视距 8 性能与画面
const readyMsView8 = await load(baseUrl + '?terrain=1&view=8&radius=8&preload=1&seed=42&time=6000');
await page.evaluate(() => { const hud = document.getElementById('hud'); if (hud) hud.style.display = 'none'; });
await page.waitForTimeout(2600);
const view8 = await page.evaluate(() => ({ stats: window.mc.stats(), workP95Ms: (() => { const values = [...window.mc.workTimes]; values.sort((a, b) => a - b); return values.length ? values[Math.min(values.length - 1, Math.floor(values.length * 0.95))] : 0; })(), loadedChunks: window.mc.chunks(), frames: window.mc.frames() }));
await page.screenshot({ path: 'docs/evidence/p2/p2-027-view8.png', type: 'png' });
console.log(`view8 fps=${view8.stats.fps.toFixed(2)} p95=${view8.stats.p95Ms.toFixed(2)} workP95=${view8.workP95Ms.toFixed(2)} draw=${view8.stats.drawCalls} quads=${view8.stats.quads} chunks=${view8.stats.chunks} sections=${view8.stats.sections} loaded=${view8.loadedChunks}`);
await browser.close();
const fpsOk = renderEnv === 'gpu' ? view8.stats.fps >= 60 - 0.5 : view8.stats.fps > 1;
const noErrors = pageErrors.length === 0 && consoleErrors.length === 0 && view8.stats.errors === 0 && up.stats.errors === 0 && distance.stats.errors === 0;
const pass = frustumOk && distanceOk && fpsOk && noErrors && view8.loadedChunks === 289 && view8.stats.chunks <= 289;
const report = {
  generatedBy: 'tools/culling-e2e.mjs', renderEnv, renderer, glVersion,
  uvInsetPx: 0.5,
  frustum: { readyMs: readyMsA, horizontal: { drawCalls: horizontal.stats.drawCalls, quads: horizontal.stats.quads, sections: horizontal.stats.sections, culledByFrustum: horizontal.stats.culledByFrustum }, up: { drawCalls: up.stats.drawCalls, quads: up.stats.quads, sections: up.stats.sections, culledByFrustum: up.stats.culledByFrustum }, pass: frustumOk, screenshots: ['docs/evidence/p2/p2-027-horizontal.png', 'docs/evidence/p2/p2-027-up.png'] },
  distance: { readyMs: readyMsDistance, loadedChunks: distance.loadedChunks, visibleChunks: distance.stats.chunks, culledByDistance: distance.stats.culledByDistance, sections: distance.stats.sections, pass: distanceOk },
  view8: { readyMs: readyMsView8, loadedChunks: view8.loadedChunks, fps: +view8.stats.fps.toFixed(2), rafP95Ms: +view8.stats.p95Ms.toFixed(2), workP95Ms: +view8.workP95Ms.toFixed(2), drawCalls: view8.stats.drawCalls, quads: view8.stats.quads, chunks: view8.stats.chunks, sections: view8.stats.sections, triangles: view8.stats.triangles, errors: view8.stats.errors, screenshot: 'docs/evidence/p2/p2-027-view8.png', fpsOk },
  pageErrors, consoleErrors, pass,
};
writeFileSync(join('docs/perf', 'P2-027-culling.json'), JSON.stringify(report, null, 2) + '\n');
if (!pass) { console.error('CULLING FAIL'); process.exit(1); }
console.log('CULLING PASS');
