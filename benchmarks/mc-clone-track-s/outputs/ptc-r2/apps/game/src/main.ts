// 游戏主入口：状态机引导、固定 tick 主循环、WebGL2 渲染、resize/HUD 同步与调试控制台。

import { BLOCK_COUNT, FixedTickLoop, Profiler, STATE_COUNT, StateMachine, blocks, install, setSnapshotProvider } from '@mc/core';
import type { ErrorTarget } from '@mc/core';
import { FlightController, Renderer } from '@mc/render';
import { World } from '@mc/world';
import { StateHasher, hashIntsLE, serializeIntsLE, yawPitchFromDirection } from '@mc/math';
import { mountCrashScreen, mountProfilerPanel } from '@mc/ui';

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
const loadingEl = document.getElementById('loading');
const hudEl = document.getElementById('hud');
if (!canvas) throw new Error('缺少 #game 画布元素');

const machine = new StateMachine();
machine.onTransition((label, _from, to) => {
  if (to === 'Playing' && loadingEl) {
    loadingEl.classList.add('hidden');
    window.setTimeout(() => { loadingEl.remove(); }, 600);
  }
});

machine.transition('Menu');
machine.transition('Loading');

const world = new World(20261209);
for (let cx = -1; cx <= 1; cx++) {
  for (let cz = -1; cz <= 1; cz++) world.genChunk(cx, cz);
}

const renderer = new Renderer(canvas);
const tickLoop = new FixedTickLoop();
const profiler = new Profiler();
const flyState = { enabled: true };

function memoryMb(): number {
  const perf = performance as unknown as { memory?: { usedJSHeapSize?: number } };
  const used = perf.memory?.usedJSHeapSize;
  return typeof used === 'number' ? used / 1048576 : 0;
}

const stats = () => ({
  fps: renderer.stats.fps,
  frameMs: renderer.stats.frameMs,
  p95Ms: renderer.stats.p95Ms,
  drawCalls: renderer.stats.drawCalls,
  quads: renderer.stats.quads,
  errors: renderer.stats.errors,
  frames: renderer.stats.frames,
  chunks: world.loadedChunks.size,
  entities: 0,
  meshQueue: 0,
  memoryMB: memoryMb(),
});

function handleResize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(window.innerWidth * dpr));
  const height = Math.max(1, Math.floor(window.innerHeight * dpr));
  renderer.resize(width, height);
  if (hudEl) {
    hudEl.dataset.width = String(width);
    hudEl.dataset.height = String(height);
    hudEl.dataset.dpr = String(dpr);
    hudEl.style.setProperty('--hud-scale', String(width / 1280));
  }
}
window.addEventListener('resize', handleResize);
handleResize();

setSnapshotProvider(() => ({
  seed: world.seed,
  state: machine.state,
  time: world.time(),
  chunks: world.loadedChunks.size,
  hash: world.hashArea(2).slice(0, 16),
  camera: { x: renderer.camera.x, y: renderer.camera.y, z: renderer.camera.z },
}));

install(window as unknown as ErrorTarget, {
  state: () => machine.state,
  context: () => ({ renderDistance: 8, seed: world.seed }),
  onError: (report) => {
    mountCrashScreen(report);
  },
});

const params = new URLSearchParams(window.location.search);

if (params.get('ui') === 'data') {
  const dataEl = document.getElementById('profiler');
  if (dataEl) {
    const spawnChunk = world.chunk(0, 0);
    const spawnSection = spawnChunk.sections.find((item) => item !== null) ?? null;
    const spawnBlock = blocks.state(spawnChunk.getBlockState(0, 64, 0)).block.id;
    dataEl.style.display = 'block';
    dataEl.textContent = [
      `方块数 ${BLOCK_COUNT} | 状态数 ${STATE_COUNT} | 出生方块 ${spawnBlock}`,
      `已加载区块 ${world.loadedChunks.size} | 区块列方块实体 ${spawnChunk.blockEntities.size} | 生物群系 ${spawnChunk.getBiome2D(0, 0)}`,
      `高度图 surface ${spawnChunk.surface[0] ?? 0} | 调色板 ${spawnSection ? spawnSection.bits : 0} bits | 光照 ${spawnSection && spawnSection.hasLight ? 'on' : 'off'}`,
    ].join('\n');
  }
}
if (params.get('ui') === 'profiler') {
  const profilerEl = document.getElementById('profiler');
  if (profilerEl) {
    mountProfilerPanel(profilerEl, () => {
      const snapshot = profiler.snapshot();
      return {
        fps: renderer.stats.fps,
        frameMs: snapshot.frames.avgMs,
        p95Ms: snapshot.frames.p95Ms,
        frames: snapshot.frames.samples,
        chunks: world.loadedChunks.size,
        entities: 0,
        meshQueue: 0,
        memoryMB: memoryMb(),
      };
    });
  }
}

if (params.get('diag') === '1') {
  window.setTimeout(() => {
    const payload = {
      version: renderer.glVersion,
      err: renderer.stats.errors,
      center: renderer.center(),
      drawCalls: renderer.stats.drawCalls,
      quads: renderer.stats.quads,
    };
    const text = JSON.stringify(payload);
    document.title = payload.err === 0 ? `DIAG ${text}` : `DIAG-ERR ${text}`;
  }, 2000);
}

const debugHudEl = document.getElementById('hud');
let debugHud = false;
const gameCanvas = document.getElementById('game') as HTMLCanvasElement | null;
const controller = new FlightController();
const initialDirection = yawPitchFromDirection([renderer.camera.targetX - renderer.camera.x, renderer.camera.targetY - renderer.camera.y, renderer.camera.targetZ - renderer.camera.z]);
controller.setPosition(renderer.camera.x, renderer.camera.y, renderer.camera.z);
controller.setYawPitch(initialDirection.yaw, initialDirection.pitch);
let flightEngaged = false;
function syncFlightCamera(): void {
  renderer.setCameraPosition(controller.x, controller.y, controller.z);
  renderer.setCameraAngles(controller.yaw, controller.pitch);
}
if (gameCanvas) {
  gameCanvas.addEventListener('click', () => {
    if (document.pointerLockElement !== gameCanvas) void gameCanvas.requestPointerLock();
  });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === gameCanvas;
    controller.pointerLocked = locked;
    if (locked) {
      controller.setPosition(renderer.camera.x, renderer.camera.y, renderer.camera.z);
      flightEngaged = true;
      syncFlightCamera();
    } else {
      controller.clearKeys();
    }
  });
  document.addEventListener('mousemove', (event) => {
    if (document.pointerLockElement !== gameCanvas) return;
    controller.addMouseDelta(event.movementX, event.movementY, 0.15);
    syncFlightCamera();
  });
}
window.addEventListener('keyup', (event) => { controller.setKey(event.code, false); });
window.addEventListener('blur', () => controller.clearKeys());

window.addEventListener('keydown', (event) => {
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
    controller.setKey(event.code, true);
    if (flyState.enabled) { flightEngaged = true; if (controller.y <= 0 && renderer.camera.y > 0) controller.y = renderer.camera.y; }
    if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
  }
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'F3') {
    event.preventDefault();
    debugHud = !debugHud;
    if (debugHudEl) debugHudEl.style.display = debugHud ? 'block' : 'none';
  } else if (event.code === 'F4') {
    const modes = ['off', 'light', 'normal', 'wireframe'] as const;
    const current = renderer.debugModeValue();
    renderer.setDebugMode(modes[(modes.indexOf(current) + 1) % modes.length]);
  } else if (event.code === 'F6') {
    renderer.setChunkBorders(!renderer.chunkBorders());
  }
});

let started = false;
let lastFrame = 0;
function frame(now: number): void {
  const dt = lastFrame > 0 ? now - lastFrame : 0;
  lastFrame = now;
  tickLoop.update(dt, () => world.tick());
  if (flightEngaged && flyState.enabled && machine.state === 'Playing') {
    controller.update(dt / 1000);
    syncFlightCamera();
  }
  renderer.render(now);
  if (debugHud && debugHudEl) {
    debugHudEl.textContent = `Quads: ${renderer.stats.quads} Draw: ${renderer.stats.drawCalls} Tris: ${renderer.stats.triangles} Queue: ${renderer.stats.meshQueue}`;
  }
  profiler.record('render', dt > 0 ? dt : 0);
  if (!started) {
    started = true;
    machine.transition('Playing');
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const mc = {
  world,
  renderer,
  stats,
  hash: (radius = 2) => world.hashArea(radius).slice(0, 16),
  teleport: (x: number, y: number, z: number) => { renderer.setCameraPosition(x, y, z); controller.setPosition(x, y, z); },
  lookAt: (x: number, y: number, z: number) => { renderer.setCameraTarget(x, y, z); },
  lookAngles: (yaw: number, pitch: number) => { controller.setYawPitch(yaw, pitch); flightEngaged = true; syncFlightCamera(); },
  controller,
  debugMode: (mode?: unknown) => { if (mode !== undefined) renderer.setDebugMode(mode); return renderer.debugModeValue(); },
  chunkBorders: (enabled?: boolean) => { if (typeof enabled === 'boolean') renderer.setChunkBorders(enabled); return renderer.chunkBorders(); },
  debugHud: (enabled?: boolean) => { if (typeof enabled === 'boolean') { debugHud = enabled; if (debugHudEl) debugHudEl.style.display = debugHud ? 'block' : 'none'; } return debugHud; },
  setBlock: (x: number, y: number, z: number, id: string) => { world.setBlock(x, y, z, id); },
  getBlock: (x: number, y: number, z: number) => world.getBlock(x, y, z),
  gen: (cx: number, cz: number) => { world.genChunk(cx, cz); },
  chunkHash: (cx: number, cz: number) => world.chunkHash(cx, cz),
  time: () => world.time(),
  fly: (enabled?: boolean) => {
    if (typeof enabled === 'boolean') flyState.enabled = enabled;
    return flyState.enabled;
  },
  state: () => machine.state,
  hashStrings: (...parts: string[]) => StateHasher.hashStrings(...parts),
  hashInts: (values: number[]) => hashIntsLE(values),
  serializeIntsHex: (values: number[]) => Array.from(serializeIntsLE(values)).map((b) => b.toString(16).padStart(2, '0')).join(''),
};
(window as unknown as { mc: typeof mc }).mc = mc;