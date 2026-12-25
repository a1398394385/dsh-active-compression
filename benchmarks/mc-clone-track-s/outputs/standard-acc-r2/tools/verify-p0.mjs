#!/usr/bin/env node
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';

import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, openPage } from './browser.mjs';
import { startStaticServer } from './serve.mjs';
import { hashBytes } from '../packages/math/src/hash.ts';

const args = process.argv.slice(2);
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : 'all';

mkdirSync('docs/evidence/p0', { recursive: true });

const server = await startStaticServer(resolve('apps/game/dist'), 0);
let browserHandle = null;
let failed = false;

function fail(message) {
  failed = true;
  console.error(`FAIL: ${message}`);
}

async function checkProfiler() {
  const { page, consoleErrors, pageErrors } = await openPage(
    browserHandle.browser,
    `${server.url}/?ui=profiler`,
    { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  );
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 8000 });
  await page.waitForFunction(
    () => {
      const panel = document.getElementById('profiler-panel');
      if (!panel) return false;
      const text = panel.innerText;
      const match = /采样帧数 (\d+)/.exec(text);
      return Boolean(match && Number(match[1]) >= 90) && /fps [1-9]/.test(text);
    },
    null,
    { timeout: 8000, polling: 250 },
  );
  const panel = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#profiler-panel .profiler-row')];
    return { count: rows.length, rows: rows.map((row) => row.textContent ?? ''), text: document.getElementById('profiler-panel')?.innerText ?? '' };
  });
  if (panel.count !== 3) fail(`profiler 面板行数应为 3，实际 ${panel.count}`);
  for (const token of ['fps', '帧', 'p95', '采样帧数', '区块数', '实体数', '网格队列', '内存 MB']) {
    if (!panel.text.includes(token)) fail(`profiler 面板缺少内容: ${token}`);
  }
  if (!/帧 \d+\.\d{2}ms/.test(panel.text)) fail(`profiler 面板缺少 帧 xx.xxms: ${panel.text}`);
  if (!/p95 \d+\.\d{2}ms/.test(panel.text)) fail(`profiler 面板缺少 p95 xx.xxms: ${panel.text}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    fail(`profiler 页面错误: ${JSON.stringify([...consoleErrors, ...pageErrors])}`);
  }
  await page.screenshot({ path: 'docs/evidence/p0/profiler.png', type: 'png' });
  await page.close();
  if (!failed) {
    console.log('profiler PASS rows=3');
    for (const row of panel.rows) console.log(`  ${row}`);
  }
}

async function checkCrash() {
  const errorPage = await openPage(browserHandle.browser, `${server.url}/`, {
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  await errorPage.page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 8000 });
  await errorPage.page.evaluate(() => {
    window.setTimeout(() => {
      throw new Error('P0-014 crash test');
    }, 0);
  });
  await errorPage.page.waitForSelector('#crash-screen', { timeout: 5000 });
  const errorText = await errorPage.page.locator('#crash-screen').innerText();
  for (const token of ['崩溃', 'P0-014 crash test', '堆栈', '世界快照', '重新加载']) {
    if (!errorText.includes(token)) fail(`error 崩溃屏缺少内容: ${token}`);
  }
  await errorPage.page.screenshot({ path: 'docs/evidence/p0/crash.png', type: 'png' });
  await errorPage.page.close();
  console.log('crash error-handler PASS');

  const rejectionPage = await openPage(browserHandle.browser, `${server.url}/`, {
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  await rejectionPage.page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 8000 });
  await rejectionPage.page.evaluate(() => {
    void Promise.reject(new Error('P0-014 rejection test'));
  });
  await rejectionPage.page.waitForSelector('#crash-screen', { timeout: 5000 });
  const rejectionText = await rejectionPage.page.locator('#crash-screen').innerText();
  if (!rejectionText.includes('P0-014 rejection test')) fail('unhandledrejection 崩溃屏未展示错误信息');
  await rejectionPage.page.close();
  console.log('crash unhandledrejection-handler PASS');
}

async function checkMc() {
  const { page, consoleErrors, pageErrors } = await openPage(
    browserHandle.browser,
    `${server.url}/`,
    { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  );
  await page.waitForFunction(() => window.mc && window.mc.state() === 'Playing', null, { timeout: 8000 });
  await page.waitForTimeout(300);
  const result = await page.evaluate(() => {
    const mc = window.mc;
    const out = { keys: Object.keys(mc), types: {} };
    for (const key of ['world', 'renderer', 'stats', 'hash', 'teleport', 'setBlock', 'getBlock', 'gen', 'chunkHash', 'time', 'fly']) {
      out.types[key] = typeof mc[key];
    }
    out.state = mc.state();
    out.hash = mc.hash(2);
    out.block0 = mc.getBlock(0, 64, 0);
    out.time = mc.time();
    mc.setBlock(3, 70, 4, 'mc:stone');
    out.getAfter = mc.getBlock(3, 70, 4);
    out.setBlockReturn = mc.setBlock(4, 70, 4, 'mc:dirt');
    out.chunkHash = mc.chunkHash(0, 0);
    out.gen = mc.gen(1, 1);
    out.teleport = mc.teleport(1.5, 70, 2.5);
    out.fly = mc.fly(true);
    out.hashValue = mc.hashValue([1, 2, 3, 4]);
    out.hashValue2 = mc.hashValue([0, 255, 16, 32, 64, 128]);
    return out;
  });
  const required = ['world', 'renderer', 'stats', 'hash', 'teleport', 'setBlock', 'getBlock', 'gen', 'chunkHash', 'time', 'fly'];
  for (const key of required) {
    if (!result.keys.includes(key)) fail(`window.mc 缺少入口: ${key}`);
    if (result.types[key] === 'undefined') fail(`window.mc.${key} 未挂载`);
  }
  if (result.state !== 'Playing') fail(`mc.state() = ${result.state}`);
  if (!/^[0-9a-f]{16}$/.test(result.hash)) fail(`mc.hash(2) 非 16 位十六进制: ${result.hash}`);
  if (typeof result.block0 !== 'string' || !result.block0.startsWith('mc:')) fail(`mc.getBlock(0,64,0) 异常: ${result.block0}`);
  if (typeof result.time !== 'number') fail(`mc.time() 类型错误: ${typeof result.time}`);
  if (result.getAfter !== 'mc:stone') fail(`mc.setBlock/getBlock 往返失败: ${result.getAfter}`);
  if (!/^[0-9a-f]{16}$/.test(result.chunkHash)) fail(`mc.chunkHash 非 16 位十六进制: ${result.chunkHash}`);
  if (!(typeof result.gen === 'number' && result.gen > 0)) fail(`mc.gen 返回值异常: ${result.gen}`);
  if (typeof result.teleport !== 'object' || result.teleport === null) fail('mc.teleport 返回值异常');
  if (result.fly !== true) fail(`mc.fly(true) 返回 ${result.fly}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    fail(`mc 页面错误: ${JSON.stringify([...consoleErrors, ...pageErrors])}`);
  }
  await page.close();
  if (!failed) {
    console.log(`mc PASS state=${result.state} hash=${result.hash} block0=${result.block0} time=${result.time} set/get=${result.getAfter} chunkHash=${result.chunkHash} gen=${result.gen}`);
  }
  return result;
}

async function checkHash(mcResult) {
  const expected = {
    first: hashBytes(new Uint8Array([1, 2, 3, 4])),
    second: hashBytes(new Uint8Array([0, 255, 16, 32, 64, 128])),
  };
  const browserFirst = mcResult?.hashValue;
  const browserSecond = mcResult?.hashValue2;
  let actualFirst = browserFirst;
  let actualSecond = browserSecond;
  if (!actualFirst || !actualSecond) {
    const { page } = await openPage(browserHandle.browser, `${server.url}/`, {
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    await page.waitForFunction(() => window.mc && typeof window.mc.hashValue === 'function', null, { timeout: 8000 });
    const values = await page.evaluate(() => ({
      first: window.mc.hashValue([1, 2, 3, 4]),
      second: window.mc.hashValue([0, 255, 16, 32, 64, 128]),
    }));
    actualFirst = values.first;
    actualSecond = values.second;
    await page.close();
  }
  if (actualFirst !== expected.first) fail(`跨端哈希不一致 first: node=${expected.first} browser=${actualFirst}`);
  if (actualSecond !== expected.second) fail(`跨端哈希不一致 second: node=${expected.second} browser=${actualSecond}`);
  if (actualFirst === expected.first && actualSecond === expected.second) {
    console.log(`hash PASS node=${expected.first} browser=${actualFirst} second=${actualSecond}`);
  }
}

try {
  browserHandle = await launchBrowser();
  console.log(`renderEnv=${browserHandle.renderEnv} renderer=${browserHandle.rendererInfo.renderer}`);
  let mcResult = null;
  if (only === 'all' || only === 'profiler') await checkProfiler();
  if (only === 'all' || only === 'crash') await checkCrash();
  if (only === 'all' || only === 'mc') mcResult = await checkMc();
  if (only === 'all' || only === 'hash') await checkHash(mcResult);
  if (failed) {
    console.error('VERIFY-P0 FAIL');
    process.exitCode = 1;
  } else {
    console.log(`VERIFY-P0 PASS (${only})`);
  }
} catch (error) {
  console.error('VERIFY-P0 FAIL:', error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (browserHandle) await browserHandle.browser.close().catch(() => {});
  await server.close();
}
