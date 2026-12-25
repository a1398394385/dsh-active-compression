#!/usr/bin/env node
// P0 浏览器 E2E：验证真实页面加载、无 FOUC、无未捕获异常、DIAG 标题与 window.mc 调试接口。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { launchBrowser } from './browser.mjs';

function argValue(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const url = argValue('--url', 'http://127.0.0.1:4173/');
function withQuery(base, updates) {
  const next = new URL(base);
  for (const [key, value] of Object.entries(updates)) next.searchParams.set(key, value);
  return next.toString();
}
const out = argValue('--out', '');
const profilerOut = argValue('--profiler-out', '');
const crashOut = argValue('--crash-out', '');
const dataOut = argValue('--data-out', '');
const viewport = { width: 1280, height: 720 };

const { browser, context, page, renderEnv, renderer, glVersion } = await launchBrowser({ viewport });
const failures = [];
const check = (name, condition, detail) => {
  if (!condition) failures.push(name);
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`);
};
const consoleErrors = [];
const pageErrors = [];
const watchPage = (p, label) => {
  p.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(`${label}: ${msg.text()}`); });
  p.on('pageerror', (err) => pageErrors.push(`${label}: ${String(err)}`));
};
watchPage(page, 'main');
await page.addInitScript(() => {
  window.__loadingTrace = { seen: false, initialVisible: false, background: '', zIndex: '', hiddenAdded: false, removed: false, removedDelayMs: -1, playingAt: -1 };
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('loading');
    if (!el) return;
    const style = getComputedStyle(el);
    const trace = window.__loadingTrace;
    trace.seen = true;
    trace.initialVisible = style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;
    trace.background = style.backgroundColor;
    trace.zIndex = style.zIndex;
    const observer = new MutationObserver(() => {
      if (el.classList.contains('hidden') && !trace.hiddenAdded) {
        trace.hiddenAdded = true;
        trace.hiddenAt = performance.now();
      }
      if (!document.getElementById('loading') && !trace.removed) {
        trace.removed = true;
        trace.removedAt = performance.now();
        trace.removedDelayMs = trace.hiddenAt ? trace.removedAt - trace.hiddenAt : -1;
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
});

await page.goto(url, { waitUntil: 'load', timeout: 20000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
await page.waitForTimeout(900);

const mainChecks = await page.evaluate(() => {
  const mc = window.mc;
  const canvas = document.getElementById('game');
  const rect = canvas.getBoundingClientRect();
  const bodyStyle = getComputedStyle(document.body);
  const before = mc.getBlock(1, 64, 1);
  mc.setBlock(1, 64, 1, 'mc:stone');
  const after = mc.getBlock(1, 64, 1);
  const state = mc.state();
  const hash = mc.hash(2);
  const block0 = mc.getBlock(0, 64, 0);
  const time = mc.time();
  const stats = mc.stats();
  return {
    trace: window.__loadingTrace,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    dpr: window.devicePixelRatio,
    rect: { width: rect.width, height: rect.height },
    bodyOverflow: bodyStyle.overflow,
    canvasCss: getComputedStyle(canvas).display,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    hud: { width: document.getElementById('hud')?.dataset.width, height: document.getElementById('hud')?.dataset.height },
    state, hash, block0, time, before, after, stats,
  };
});

check('loading 初始可见且不透明背景 #101418 z-index 10', mainChecks.trace.seen && mainChecks.trace.initialVisible && mainChecks.trace.background === 'rgb(16, 20, 24)' && mainChecks.trace.zIndex === '10', mainChecks.trace);
check('Playing 后 add(hidden) 并在约 600ms 后移除', mainChecks.trace.hiddenAdded && mainChecks.trace.removed && Math.abs(mainChecks.trace.removedDelayMs - 600) < 250, { hiddenAdded: mainChecks.trace.hiddenAdded, removed: mainChecks.trace.removed, removedDelayMs: Math.round(mainChecks.trace.removedDelayMs) });
check('全屏 canvas 与隐藏滚动条', mainChecks.bodyOverflow === 'hidden' && mainChecks.rect.width === mainChecks.innerWidth && mainChecks.rect.height === mainChecks.innerHeight && mainChecks.canvasCss === 'block', { rect: mainChecks.rect, innerWidth: mainChecks.innerWidth, innerHeight: mainChecks.innerHeight });
check('resize 按 min(dpr,2) 同步 canvas 与 hud', mainChecks.canvasWidth === Math.floor(mainChecks.innerWidth * Math.min(mainChecks.dpr || 1, 2)) && mainChecks.hud.width === String(mainChecks.canvasWidth) && mainChecks.hud.height === String(mainChecks.canvasHeight), { canvasWidth: mainChecks.canvasWidth, canvasHeight: mainChecks.canvasHeight, hud: mainChecks.hud });
check('mc.state() === Playing', mainChecks.state === 'Playing', mainChecks.state);
check('mc.hash(2) 为 16 位十六进制串', /^[0-9a-f]{16}$/.test(mainChecks.hash), mainChecks.hash);
check('mc.getBlock(0,64,0) 返回方块 id 字符串', typeof mainChecks.block0 === 'string' && mainChecks.block0.length > 0, mainChecks.block0);
check('mc.time() 返回数值', typeof mainChecks.time === 'number', mainChecks.time);
check('mc.setBlock/getBlock 往返 mc:stone', mainChecks.after === 'mc:stone', { before: mainChecks.before, after: mainChecks.after });
check('渲染统计含 fps/drawCalls/quads 且 errors=0', mainChecks.stats.errors === 0 && mainChecks.stats.drawCalls >= 1 && mainChecks.stats.quads >= 1 && typeof mainChecks.stats.fps === 'number', mainChecks.stats);

const diagPage = await context.newPage();
watchPage(diagPage, 'diag');
await diagPage.goto(withQuery(url, { diag: '1', workers: '4' }), { waitUntil: 'load', timeout: 20000 });
await diagPage.waitForTimeout(2700);
const title = await diagPage.title();
let diag = null;
if (title.startsWith('DIAG ')) {
  try { diag = JSON.parse(title.slice(5)); } catch { diag = null; }
}
check('diag 标题为 DIAG {...} 且 err=0、含 version/center/drawCalls/quads', Boolean(diag) && diag.err === 0 && typeof diag.version === 'string' && Array.isArray(diag.center) && typeof diag.drawCalls === 'number' && typeof diag.quads === 'number', title);

const hudPage = await context.newPage();
watchPage(hudPage, 'hud');
await hudPage.goto(withQuery(url, {}), { waitUntil: 'load', timeout: 20000 });
await hudPage.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
await hudPage.waitForTimeout(400);
const initialStats = await hudPage.evaluate(() => {
  const s = window.mc.renderer.stats;
  return { drawCalls: s.drawCalls, triangles: s.triangles, quads: s.quads, programs: s.programs, textures: s.textures, buffers: s.buffers, stateChanges: s.stateChanges };
});
await hudPage.keyboard.press('F3');
await hudPage.waitForTimeout(250);
const hudText = await hudPage.evaluate(() => document.getElementById('hud')?.textContent ?? '');
check('F3 HUD 显示 Quads/Draw/Tris 且 N>0', /Quads: \d+ Draw: \d+ Tris: \d+/.test(hudText) && initialStats.drawCalls > 0 && initialStats.triangles > 0 && initialStats.quads > 0, { hudText, initialStats });
check('renderer.stats 含六项 GL 统计且 programs/textures/buffers 稳定', initialStats.programs >= 1 && initialStats.textures >= 1 && initialStats.buffers > 0 && initialStats.stateChanges >= 0, initialStats);
await hudPage.evaluate(() => { window.mc.renderer.setCameraTarget(6, 7, 20); });
await hudPage.waitForTimeout(300);
const rotatedStats = await hudPage.evaluate(() => {
  const s = window.mc.renderer.stats;
  return { drawCalls: s.drawCalls, triangles: s.triangles, quads: s.quads, programs: s.programs, textures: s.textures, buffers: s.buffers };
});
check('切视角后 Draw/Quads 变化且资源计数稳定不增长', rotatedStats.drawCalls < initialStats.drawCalls && rotatedStats.quads < initialStats.quads && rotatedStats.programs === initialStats.programs && rotatedStats.textures === initialStats.textures && rotatedStats.buffers === initialStats.buffers, { initialStats, rotatedStats });

const dataPage = await context.newPage();
watchPage(dataPage, 'data');
await dataPage.goto(withQuery(url, { ui: 'data' }), { waitUntil: 'load', timeout: 20000 });
await dataPage.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
await dataPage.waitForTimeout(400);
const dataCheck = await dataPage.evaluate(() => {
  const el = document.getElementById('profiler');
  return { display: el ? getComputedStyle(el).display : 'missing', text: el ? el.textContent ?? '' : '' };
});
const dataKeys = ['方块数', '状态数', '区块', '高度图', '生物群系', 'bits'];
check('?ui=data P1 数据结构面板可见且含方块/状态/区块/高度图/生物群系', dataCheck.display !== 'none' && dataKeys.every((key) => dataCheck.text.includes(key)), dataCheck);
if (dataOut) {
  mkdirSync(dirname(dataOut), { recursive: true });
  const dshot = await dataPage.screenshot({ path: dataOut, type: 'png', fullPage: false });
  console.log(`dataScreenshot=${dataOut} bytes=${dshot.length}`);
}
const profilerPage = await context.newPage();
watchPage(profilerPage, 'profiler');
await profilerPage.goto(withQuery(url, { ui: 'profiler' }), { waitUntil: 'load', timeout: 20000 });
await profilerPage.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
await profilerPage.waitForTimeout(900);
const profilerCheck = await profilerPage.evaluate(() => {
  const el = document.getElementById('profiler');
  const text = el ? el.textContent ?? '' : '';
  const lines = text.split('\n');
  return { display: el ? getComputedStyle(el).display : 'missing', lines, text };
});
const profilerRequired = ['fps', '帧 ', 'ms', 'p95', '采样帧数', '区块数', '实体数', '网格队列', '内存', 'MB'];
check('?ui=profiler 面板 3 行并含全部指标', profilerCheck.display !== 'none' && profilerCheck.lines.length === 3 && profilerCheck.lines.every((line) => line.trim().length > 0) && profilerRequired.every((key) => profilerCheck.text.includes(key)), profilerCheck);
if (profilerOut) {
  mkdirSync(dirname(profilerOut), { recursive: true });
  const pshot = await profilerPage.screenshot({ path: profilerOut, type: 'png', fullPage: false });
  console.log(`profilerScreenshot=${profilerOut} bytes=${pshot.length}`);
}
if (crashOut) {
  const crashPage = await context.newPage();
  await crashPage.goto(url, { waitUntil: 'load', timeout: 20000 });
  await crashPage.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
  await crashPage.evaluate(() => { window.setTimeout(() => { throw new Error('p0-crash-probe'); }, 0); });
  await crashPage.waitForSelector('#crash-screen', { timeout: 5000 });
  const crashInfo = await crashPage.evaluate(() => {
    const el = document.getElementById('crash-screen');
    const text = el ? el.textContent ?? '' : '';
    return { visible: Boolean(el) && getComputedStyle(el).display !== 'none', hasTitle: text.includes('游戏崩溃'), hasMessage: text.includes('p0-crash-probe'), hasStack: text.includes('堆栈信息'), hasSnapshot: text.includes('世界快照'), hasAdvice: text.includes('恢复建议'), hasReload: Boolean(document.getElementById('crash-reload')) };
  });
  check('未捕获异常触发可见崩溃屏并含可读诊断报告与恢复指引', Object.values(crashInfo).every(Boolean), crashInfo);
  mkdirSync(dirname(crashOut), { recursive: true });
  const cshot = await crashPage.screenshot({ path: crashOut, type: 'png', fullPage: false });
  console.log(`crashScreenshot=${crashOut} bytes=${cshot.length}`);
  await crashPage.close();
}
check('0 未捕获页面异常', pageErrors.length === 0, pageErrors);
check('0 Console error', consoleErrors.length === 0, consoleErrors);

if (out) {
  mkdirSync(dirname(out), { recursive: true });
  const shot = await page.screenshot({ path: out, type: 'png', fullPage: false });
  console.log(`screenshot=${out} bytes=${shot.length}`);
}

const summary = { renderEnv, renderer, glVersion, url, viewport, mainChecks, diagTitle: title, diag, pageErrors, consoleErrors, failures };
console.log('E2E_SUMMARY ' + JSON.stringify(summary));
await browser.close();
if (failures.length > 0) {
  console.error('E2E FAIL: ' + failures.join(', '));
  process.exit(1);
}
console.log('E2E PASS');