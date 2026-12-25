#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';

const args = process.argv.slice(2);
let screenshotPath = 'docs/evidence/p0/e2e.png';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--screenshot') screenshotPath = args[++i] ?? screenshotPath;
}

const server = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
try {
  browserHandle = await launchBrowser();
  const { browser, rendererInfo, renderEnv, usedFallback } = browserHandle;
  const { page, consoleErrors, pageErrors, failedRequests } = await openPage(
    browser,
    `${server.url}/?diag=1&workers=4`,
    { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  );
  await page.waitForFunction(() => document.title.startsWith('DIAG'), null, { timeout: 8000 });
  const title = await page.title();
  if (!title.startsWith('DIAG ')) {
    throw new Error(`DIAG 标题异常: ${title}`);
  }
  const diag = JSON.parse(title.slice('DIAG '.length));
  if (diag.err !== 0) throw new Error(`gl.getError 非 0: ${JSON.stringify(diag)}`);
  for (const key of ['gl', 'err', 'center', 'drawCalls', 'quads']) {
    if (!(key in diag)) throw new Error(`DIAG 缺少字段 ${key}: ${JSON.stringify(diag)}`);
  }
  await page.waitForTimeout(1200);
  const canvasInfo = await page.evaluate(() => {
    const canvas = document.getElementById('game');
    const loading = document.getElementById('loading');
    return {
      width: canvas?.width ?? 0,
      height: canvas?.height ?? 0,
      cssWidth: canvas?.clientWidth ?? 0,
      cssHeight: canvas?.clientHeight ?? 0,
      loadingRemoved: loading === null,
      bodyOverflow: getComputedStyle(document.body).overflow,
      bodyMargin: getComputedStyle(document.body).margin,
      mcState: window.mc ? window.mc.state() : null,
      fps: window.mc ? window.mc.renderer.stats.fps : 0,
      frames: window.mc ? window.mc.renderer.stats.frames : 0,
    };
  });
  if (canvasInfo.width < 1280 || canvasInfo.height < 720) {
    throw new Error(`canvas 分辨率不足: ${canvasInfo.width}x${canvasInfo.height}`);
  }
  if (!canvasInfo.loadingRemoved) throw new Error('loading 遮罩在进入 Playing 后未移除');
  if (canvasInfo.bodyOverflow !== 'hidden') throw new Error(`body overflow 应为 hidden，实际 ${canvasInfo.bodyOverflow}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0 || failedRequests.length > 0) {
    throw new Error(
      `页面存在错误: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)} request=${JSON.stringify(failedRequests)}`,
    );
  }
  if (!(canvasInfo.fps > 0) || !(canvasInfo.frames > 10)) {
    throw new Error(`fps 采样异常: fps=${canvasInfo.fps} frames=${canvasInfo.frames}`);
  }
  mkdirSync(dirname(screenshotPath), { recursive: true });
  mkdirSync('docs/evidence/p0', { recursive: true });
  await page.screenshot({ path: screenshotPath, type: 'png' });
  const result = {
    pass: true,
    renderEnv,
    renderer: rendererInfo.renderer,
    glVersion: rendererInfo.version,
    usedFallback,
    diag,
    canvas: canvasInfo,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    screenshot: screenshotPath,
  };
  writeFileSync('docs/evidence/p0/e2e.json', JSON.stringify(result, null, 2));
  console.log(`renderEnv=${renderEnv} renderer=${rendererInfo.renderer}`);
  console.log(`glVersion=${rendererInfo.version} usedFallback=${usedFallback}`);
  console.log(`DIAG=${JSON.stringify(diag)}`);
  console.log(`canvas=${canvasInfo.width}x${canvasInfo.height} fps=${canvasInfo.fps.toFixed(1)} frames=${canvasInfo.frames} mcState=${canvasInfo.mcState}`);
  console.log(`consoleErrors=0 pageErrors=0 failedRequests=0`);
  console.log(`screenshot=${screenshotPath}`);
  console.log('E2E PASS');
} catch (error) {
  console.error('E2E FAIL:', error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await server.close();
}
