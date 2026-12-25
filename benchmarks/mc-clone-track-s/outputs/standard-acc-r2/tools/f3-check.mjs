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
function log(message) {
  lines.push(message);
  console.log(message);
}

const server = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let exitCode = 0;
try {
  browserHandle = await launchBrowser();
  const url = `${server.url}/?greedy=1&seed=12345&diag=1`;
  const opened = await openPage(browserHandle.browser, url, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = opened.page;
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 30000 });
  await page.evaluate(() => new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(resolvePromise))));
  await page.evaluate(() => window.mc.setF3(true));
  await page.waitForFunction(() => /Quads:\s*\d+\s+Draw:\s*\d+\s+Tris:\s*\d+/.test(document.getElementById('f3-debug')?.textContent ?? ''), null, { timeout: 10000 });
  const first = await page.evaluate(() => {
    const text = document.getElementById('f3-debug')?.textContent ?? '';
    const stats = window.mc.stats().renderer;
    return { text, stats, fps: stats.fps };
  });
  const match = /Quads:\s*(\d+)\s+Draw:\s*(\d+)\s+Tris:\s*(\d+)/.exec(first.text);
  if (!match) throw new Error(`F3 文本缺少统计: ${first.text}`);
  const quads = Number(match[1]);
  const draw = Number(match[2]);
  const tris = Number(match[3]);
  await page.evaluate(async () => {
    const y = window.mc.camera.position.y;
    window.mc.setCamera(window.mc.camera.position.x, y, window.mc.camera.position.z, 180, -15);
    await new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(resolvePromise)));
  });
  const second = await page.evaluate(() => {
    const text = document.getElementById('f3-debug')?.textContent ?? '';
    const stats = window.mc.stats().renderer;
    return { text, stats };
  });
  const match2 = /Quads:\s*(\d+)\s+Draw:\s*(\d+)\s+Tris:\s*(\d+)/.exec(second.text);
  if (!match2) throw new Error(`旋转后 F3 文本缺少统计: ${second.text}`);
  const draw2 = Number(match2[2]);
  const programsOk = first.stats.programs === second.stats.programs && first.stats.programs > 0;
  const texturesOk = first.stats.textures === second.stats.textures && first.stats.textures > 0;
  const glOk = await page.evaluate(() => window.mc.renderer.errors === 0);
  const errors = [...opened.consoleErrors, ...opened.pageErrors, ...opened.failedRequests];
  mkdirSync('docs/evidence/p2', { recursive: true });
  const screenshotPath = 'docs/evidence/p2/p2-019-f3.png';
  await page.screenshot({ path: screenshotPath, type: 'png' });
  const result = {
    pass: quads > 0 && draw > 0 && tris > 0 && draw2 !== draw && programsOk && texturesOk && glOk && errors.length === 0,
    renderEnv: browserHandle.renderEnv,
    renderer: browserHandle.rendererInfo.renderer,
    f3Text: first.text,
    f3TextAfterRotate: second.text,
    quads,
    drawCalls: draw,
    drawCallsAfterRotate: draw2,
    triangles: tris,
    programs: first.stats.programs,
    textures: first.stats.textures,
    stateChanges: first.stats.stateChanges,
    buffers: first.stats.buffers,
    chunks: first.stats.chunks,
    sections: first.stats.sections,
    programsOk,
    texturesOk,
    glOk,
    consoleErrors: errors,
    screenshot: screenshotPath,
  };
  writeFileSync('docs/evidence/p2/p2-019-f3.json', JSON.stringify(result, null, 2));
  log(`renderEnv=${result.renderEnv} renderer=${result.renderer}`);
  log(`f3="${first.text.replace(/\n/g, ' | ')}"`);
  log(`afterRotate="${second.text.replace(/\n/g, ' | ')}"`);
  log(
    `quads=${quads} draw=${draw} drawAfterRotate=${draw2} tris=${tris} programs=${result.programs} textures=${result.textures} ` +
      `stateChanges=${result.stateChanges} buffers=${result.buffers} chunks=${result.chunks} sections=${result.sections} glOk=${glOk}`,
  );
  log(result.pass ? 'F3 PASS' : 'F3 FAIL');
  if (!result.pass) exitCode = 1;
  await page.close();
} catch (error) {
  log(`F3 ERROR: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  writeFileSync('docs/evidence/p2/p2-019-f3.log', `${lines.join('\n')}\n`);
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await server.close();
}
process.exitCode = exitCode;
