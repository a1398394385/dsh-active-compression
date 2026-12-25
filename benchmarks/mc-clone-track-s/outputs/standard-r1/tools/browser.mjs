// 硬件 GPU 优先的浏览器启动器；仅在硬件 WebGL2 返回 null 时回退软件渲染。
import { chromium } from "playwright-core";

const HARDWARE_ARGS = ["--no-sandbox"];
const softwareFallbackArgs = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

async function probeWebGL2(page) {
  return await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return { ok: false, version: null, renderer: null };
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return {
      ok: true,
      version: String(gl.getParameter(gl.VERSION)),
      renderer: String(renderer),
    };
  });
}

export async function launchBrowser(options = {}) {
  const viewport = options.viewport ?? { width: 1280, height: 720 };
  let browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: HARDWARE_ARGS,
  });
  let page = await browser.newPage({ viewport });
  let probe = await probeWebGL2(page);
  if (probe.ok) {
    return {
      browser,
      page,
      renderEnv: "gpu",
      renderer: probe.renderer,
      glVersion: probe.version,
    };
  }
  await page.close();
  await browser.close();
  // 回退分支：仅当硬件 getContext('webgl2') 返回 null 时启用。
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: softwareFallbackArgs,
  });
  page = await browser.newPage({ viewport });
  probe = await probeWebGL2(page);
  if (!probe.ok) {
    await browser.close();
    throw new Error("WebGL2 在硬件与软件回退模式下均不可用");
  }
  return {
    browser,
    page,
    renderEnv: "software",
    renderer: probe.renderer,
    glVersion: probe.version,
  };
}

export function attachErrorCollectors(page) {
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  return errors;
}

export function argValue(name, fallback = null) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

