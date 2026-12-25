#!/usr/bin/env node
// Playwright 启动封装：优先默认硬件 GPU 探测 WebGL2，仅创建失败时回退 SwiftShader。
import { chromium } from 'playwright';

export const DEFAULT_VIEWPORT = { width: 1280, height: 720 };

async function probeWebGL2(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return { webgl2: false, renderer: '', version: '' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const version = gl.getParameter(gl.VERSION);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return { webgl2: true, renderer: String(renderer), version: String(version) };
  });
}

export async function launchBrowser(options = {}) {
  const headless = options.headless ?? true;
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const baseArgs = ['--no-sandbox'];
  let browser = await chromium.launch({ channel: 'chrome', headless, args: baseArgs });
  let context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  let page = await context.newPage();
  let probe = await probeWebGL2(page);
  let renderEnv = probe.webgl2 ? 'gpu' : 'software';
  if (!probe.webgl2) {
    // 硬件 WebGL2 创建失败时才回退软件光栅化，避免默认强压 SwiftShader 扼杀帧率
    await browser.close();
    const fallbackArgs = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
    browser = await chromium.launch({ channel: 'chrome', headless, args: fallbackArgs });
    context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    page = await context.newPage();
    probe = await probeWebGL2(page);
    if (!probe.webgl2) {
      await browser.close();
      throw new Error('WebGL2 不可用：默认硬件与 SwiftShader 回退均失败');
    }
    renderEnv = 'software';
  }
  await page.close();
  const appPage = await context.newPage();
  return { browser, context, page: appPage, viewport, renderEnv, renderer: probe.renderer, glVersion: probe.version };
}
