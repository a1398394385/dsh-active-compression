#!/usr/bin/env node
// G2 门禁 6 场景全新截图：从 index.html 真实地形模式采集，两轮差异 <0.5% 且 1280×720。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { launchBrowser } from './browser.mjs';

const argValue = (name, fallback) => { const idx = process.argv.indexOf(name); return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback; };
const baseUrl = argValue('--url', 'http://127.0.0.1:4173/index.html');
const outDir = argValue('--out-dir', 'docs/evidence/phase-gates/G2');
mkdirSync(outDir, { recursive: true });
const sceneNames = ['spawn-island', 'spawn-seed12345', 'cam-forest', 'canyon', 'third-person', 'ao-corner'];
function compare(aBuf, bBuf) {
  const a = PNG.sync.read(aBuf); const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) return 100;
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) { if (Math.abs(a.data[i] - b.data[i]) > 8 || Math.abs(a.data[i + 1] - b.data[i + 1]) > 8 || Math.abs(a.data[i + 2] - b.data[i + 2]) > 8) diff++; }
  return diff / (a.width * a.height) * 100;
}
const { browser, page, renderEnv, renderer, glVersion } = await launchBrowser();
const pageErrors = []; const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
const scenes = [];
for (let index = 0; index < sceneNames.length; index++) {
  const name = sceneNames[index];
  const results = [];
  for (let run = 0; run < 2; run++) {
    await page.goto(baseUrl + `?parity=1&preload=1&seed=42&greedy=1&smooth=1&ao=1&cam=${index}`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.mc) && window.mc.ready === true && window.mc.state() === 'Playing', null, { timeout: 30000 });
    await page.waitForTimeout(160);
    results.push(await page.screenshot({ type: 'png' }));
  }
  const file = join(outDir, `g2-scene-${name}.png`);
  writeFileSync(file, results[0]);
  const diffPct = compare(results[0], results[1]);
  const png = PNG.sync.read(results[0]);
  const colors = new Set(); for (let i = 0; i < png.data.length; i += 4 * 97) colors.add(`${png.data[i]},${png.data[i + 1]},${png.data[i + 2]}`);
  const pass = diffPct < 0.5 && png.width >= 1280 && png.height >= 720 && colors.size >= 12;
  scenes.push({ index, name, file, resolution: `${png.width}x${png.height}`, colors: colors.size, diffPct: +diffPct.toFixed(4), pass });
  console.log(`scene ${index} ${name}: diff=${diffPct.toFixed(4)}% resolution=${png.width}x${png.height} colors=${colors.size} pass=${pass}`);
}
await browser.close();
const pass = scenes.length === 6 && scenes.every((s) => s.pass) && pageErrors.length === 0 && consoleErrors.length === 0;
const report = { generatedBy: 'tools/g2-scenes.mjs', renderEnv, renderer, glVersion, url: baseUrl, sceneNames, scenes, pageErrors, consoleErrors, pass };
writeFileSync(join(outDir, 'g2-scenes.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ scenes: scenes.map((s) => ({ name: s.name, diffPct: s.diffPct, pass: s.pass })), pass }));
if (!pass) { console.error('G2 SCENES FAIL'); process.exit(1); }
console.log('G2 SCENES PASS');
