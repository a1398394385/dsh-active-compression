process.env.NO_PROXY = '*';
process.env.no_proxy = '*';
process.env.HTTP_PROXY = '';
process.env.HTTPS_PROXY = '';

import { chromium } from 'playwright-core';

const HARDWARE_ARGS = ['--no-sandbox'];
const SWIFTSHADER_FALLBACK_ARGS = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

async function launchWithArgs(args) {
  return chromium.launch({ channel: 'chrome', headless: true, args });
}

async function probeWebGL2(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      if (!gl) return { ok: false, renderer: null, version: null };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererName = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return {
        ok: true,
        renderer: String(rendererName ?? 'unknown'),
        version: String(gl.getParameter(gl.VERSION) ?? 'unknown'),
      };
    });
  } finally {
    await page.close();
  }
}

export async function launchBrowser() {
  let browser = null;
  let rendererInfo = null;
  let usedFallback = false;
  try {
    browser = await launchWithArgs(HARDWARE_ARGS);
    const info = await probeWebGL2(browser);
    if (info.ok) {
      rendererInfo = info;
    } else {
      await browser.close();
      browser = null;
    }
  } catch (error) {
    console.warn(`[browser] 默认硬件 GPU 启动或探测失败，进入 fallback 分支: ${error instanceof Error ? error.message : String(error)}`);
    if (browser) await browser.close().catch(() => {});
    browser = null;
  }
  if (!browser) {
    usedFallback = true;
    browser = await launchWithArgs(SWIFTSHADER_FALLBACK_ARGS);
    const info = await probeWebGL2(browser);
    if (!info.ok) {
      await browser.close();
      throw new Error('WebGL2 在默认硬件模式与 SwiftShader fallback 下均不可用');
    }
    rendererInfo = info;
  }
  const renderer = rendererInfo.renderer ?? '';
  const isSoftware = usedFallback || /swiftshader|llvmpipe|software|basic render/i.test(renderer);
  return {
    browser,
    rendererInfo,
    renderEnv: isSoftware ? 'software' : 'gpu',
    usedFallback,
  };
}

export async function openPage(browser, url, options = {}) {
  const page = await browser.newPage({
    viewport: options.viewport ?? { width: 1280, height: 720 },
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
  });
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => {
    failedRequests.push(`${request.url()} ${request.failure()?.errorText ?? ''}`);
  });
  await page.goto(url, { waitUntil: 'load' });
  return { page, consoleErrors, pageErrors, failedRequests };
}
