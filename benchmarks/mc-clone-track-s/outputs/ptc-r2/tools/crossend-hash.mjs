#!/usr/bin/env node
// 跨端一致性校验：Node 与真实浏览器对同一输入计算状态哈希与序列化字节并逐项比对。
import { launchBrowser } from './browser.mjs';

const nodeHash = await import(new URL('../packages/math/src/hash.ts', import.meta.url).href);
const sampleStrings = ['mc-clone-p0-015', 'ab', 'c'];
const sampleInts = [1, -2, 300, 123456789];
const nodeResult = {
  hashStrings: nodeHash.StateHasher.hashStrings(...sampleStrings),
  hashInts: nodeHash.hashIntsLE(sampleInts),
  serializeIntsHex: Array.from(nodeHash.serializeIntsLE(sampleInts)).map((b) => b.toString(16).padStart(2, '0')).join(''),
};

const url = process.argv[2] ?? 'http://127.0.0.1:4173/';
const { browser, page, renderEnv, renderer } = await launchBrowser();
await page.goto(url, { waitUntil: 'load', timeout: 20000 });
await page.waitForFunction(() => Boolean(window.mc) && window.mc.state() === 'Playing', null, { timeout: 15000 });
const browserResult = await page.evaluate(({ strings, ints }) => ({
  hashStrings: window.mc.hashStrings(...strings),
  hashInts: window.mc.hashInts(ints),
  serializeIntsHex: window.mc.serializeIntsHex(ints),
}), { strings: sampleStrings, ints: sampleInts });
await browser.close();
const ok = JSON.stringify(nodeResult) === JSON.stringify(browserResult);
console.log(`renderEnv=${renderEnv} renderer=${renderer}`);
console.log(`node=${JSON.stringify(nodeResult)}`);
console.log(`browser=${JSON.stringify(browserResult)}`);
console.log(ok ? 'CROSSEND HASH PASS' : 'CROSSEND HASH FAIL');
process.exit(ok ? 0 : 1);
