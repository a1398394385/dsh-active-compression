import {
  DEFAULT_SETTINGS,
  DiagnosticCollector,
  FixedTickLoop,
  GameStateMachine,
  Logger,
  Profiler,
  installCrashHandler,
  setSnapshotProvider,
} from '@mc/core';
import { World, ChunkStreamer, TicketManager, WorldTicker } from '@mc/world';
import { Renderer, stepFlight, applyMouseLook } from '@mc/render';
import { Hud, createProfilerPanel } from '@mc/ui';
import { hashBytes } from '@mc/math';

interface PerformanceMemoryInfo {
  usedJSHeapSize: number;
}

type PerformanceWithMemory = Performance & { memory?: PerformanceMemoryInfo };

const params = new URLSearchParams(window.location.search);
const canvas = document.getElementById('game') as HTMLCanvasElement | null;
if (!canvas) throw new Error('缺少 #game canvas');
const loading = document.getElementById('loading');

const stateMachine = new GameStateMachine();
const logger = new Logger(200);
const diagnostics = new DiagnosticCollector(500);
diagnostics.attach(logger);
const profiler = new Profiler();
const worldSeedParam = params.get('seed');
const worldSeed = worldSeedParam !== null && Number.isFinite(Number(worldSeedParam)) ? Number(worldSeedParam) : 12345;
const world = new World(worldSeed);
const spawnY = world.generator.heightAt(0, 0) + 12;
const player = { x: 0.5, y: spawnY, z: 0.5, yaw: 0, pitch: -12, fly: false };
const timeParam = params.get('time');
const dayFraction = timeParam !== null && Number.isFinite(Number(timeParam)) ? Number(timeParam) : 0.25;
const weatherParam = params.get('weather');
const weather = weatherParam === 'rain' || weatherParam === 'thunder' ? weatherParam : 'clear';

const renderer = new Renderer(canvas, {
  greedy: params.get('greedy') !== '0',
  smoothLighting: params.get('smooth') !== '0',
  dayFraction,
  weather,
  seed: worldSeed,
  viewDistance: Math.max(1, Math.min(12, Number(params.get('view') ?? '3') || 3)),
});
const viewRadius = Math.max(1, Math.min(12, Number(params.get('view') ?? '3') || 3));
const preloadRadius = Math.min(viewRadius, 3);
const debugParam = params.get('debug');
if (debugParam !== null) renderer.setDebugMode(debugParam);
const bootStart = performance.now();
const tickets = new TicketManager();
const streamer = new ChunkStreamer(world, renderer, tickets, { chunksPerFrame: 1, maxMeshQueue: 48 });
const worldTicker = new WorldTicker(tickets);
streamer.addPlayerTicket('player', player.x, player.z, viewRadius, 'FULL');
for (let cz = -preloadRadius; cz <= preloadRadius; cz++) {
  for (let cx = -preloadRadius; cx <= preloadRadius; cx++) {
    world.gen(cx, cz);
  }
}
streamer.prewarm(0, 0, preloadRadius);
let prewarmSections = 0;
while (renderer.stats.meshQueue > 0) {
  const step = renderer.rebuildDirty({ maxSections: 1, budgetMs: 4 });
  prewarmSections += step.built;
  if (prewarmSections > 20000) break;
}
const bootMs = performance.now() - bootStart;
const hud = new Hud();

const f3Overlay = document.createElement('div');
f3Overlay.id = 'f3-debug';
f3Overlay.style.display = 'none';
document.body.appendChild(f3Overlay);

function updateF3Overlay(): void {
  if (f3Overlay.style.display === 'none') return;
  const biome = world.generator.biomeSource.biomeNameAt(Math.floor(player.x), Math.floor(player.z));
  f3Overlay.textContent =
    `XYZ: ${player.x.toFixed(1)} / ${player.y.toFixed(1)} / ${player.z.toFixed(1)} | Biome: ${biome}\n` +
    `Quads: ${renderer.stats.quads} Draw: ${renderer.stats.drawCalls} Tris: ${renderer.stats.triangles}\n` +
    `MeshQueue: ${renderer.stats.meshQueue} LastMesh: ${renderer.stats.lastMeshMs.toFixed(2)}ms`;
}

function setF3Visible(visible: boolean): void {
  f3Overlay.style.display = visible ? 'block' : 'none';
  updateF3Overlay();
}

const pressedKeys = new Set<string>();
window.addEventListener('keydown', (event) => {
  pressedKeys.add(event.code);
  if (event.key === 'F3') {
    event.preventDefault();
    setF3Visible(f3Overlay.style.display === 'none');
  } else if (event.key === 'Escape') {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    pressedKeys.clear();
  } else if (event.key === 'ArrowLeft') {
    player.yaw += 15;
  } else if (event.key === 'ArrowRight') {
    player.yaw -= 15;
  } else if (event.key === 'ArrowUp') {
    player.pitch = Math.max(-89, player.pitch - 10);
  } else if (event.key === 'ArrowDown') {
    player.pitch = Math.min(89, player.pitch + 10);
  }
});

window.addEventListener('keyup', (event) => {
  pressedKeys.delete(event.code);
});

canvas.addEventListener('click', () => {
  if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
});
let pointerLocked = false;
document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;
  logger.debug('input', pointerLocked ? '指针已锁定' : '指针已释放');
});
window.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  const look = applyMouseLook(player.yaw, player.pitch, event.movementX, event.movementY);
  player.yaw = look.yawDeg;
  player.pitch = look.pitchDeg;
});

function applyResize(): void {
  const dpr = Math.min(window.devicePixelRatio, 2);
  renderer.resize(window.innerWidth, window.innerHeight, dpr);
  hud.resize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', applyResize);
applyResize();

let profilerPanel: ReturnType<typeof createProfilerPanel> | null = null;
if (params.get('ui') === 'profiler') {
  profilerPanel = createProfilerPanel();
  document.body.appendChild(profilerPanel.element);
}

function readMemoryMB(): number {
  const perf = performance as PerformanceWithMemory;
  if (!perf.memory) return 0;
  return perf.memory.usedJSHeapSize / (1024 * 1024);
}

let lastPanelUpdate = 0;
function updatePanel(now: number): void {
  if (!profilerPanel) return;
  if (now - lastPanelUpdate < 250) return;
  lastPanelUpdate = now;
  profilerPanel.update({
    fps: renderer.stats.fps,
    frameMs: renderer.stats.frameMs,
    p95Ms: renderer.stats.p95Ms,
    sampleFrames: renderer.stats.frames,
    chunks: world.stats().chunks,
    entities: 0,
    meshQueue: renderer.stats.meshQueue,
    lastMeshMs: renderer.stats.lastMeshMs,
    memoryMB: readMemoryMB(),
  });
}

renderer.render();

stateMachine.onTransition((_from, to) => {
  if (to === 'Playing' && loading) {
    loading.classList.add('hidden');
    window.setTimeout(() => loading.remove(), 600);
  }
});
stateMachine.transition('Menu');
stateMachine.transition('Loading');
stateMachine.transition('Playing');
logger.info('boot', '世界已就绪', { seed: world.seed });

const tickLoop = new FixedTickLoop();
let lastFrame = performance.now();
function applyFlight(dtSeconds: number): void {
  if (!player.fly) return;
  let forward = 0;
  let right = 0;
  let up = 0;
  if (pressedKeys.has('KeyW')) forward += 1;
  if (pressedKeys.has('KeyS')) forward -= 1;
  if (pressedKeys.has('KeyD')) right += 1;
  if (pressedKeys.has('KeyA')) right -= 1;
  if (pressedKeys.has('Space')) up += 1;
  if (pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight')) up -= 1;
  const sprint = pressedKeys.has('ControlLeft') || pressedKeys.has('ControlRight');
  const next = stepFlight(
    { x: player.x, y: player.y, z: player.z, yawDeg: player.yaw, pitchDeg: player.pitch },
    { forward, right, up, sprint },
    dtSeconds,
  );
  player.x = next.x;
  player.y = next.y;
  player.z = next.z;
  player.yaw = next.yawDeg;
  player.pitch = next.pitchDeg;
}

function frame(now: number): void {
  const dt = now - lastFrame;
  lastFrame = now;
  const frameStart = performance.now();
  tickLoop.update(dt, () => {
    world.tick();
    worldTicker.tick();
  });
  applyFlight(Math.min(0.1, Math.max(0, dt / 1000)));
  streamer.updatePlayerPosition('player', player.x, player.z, viewRadius);
  streamer.tick();
  renderer.rebuildDirty({ maxSections: 1, budgetMs: 4 });
  renderer.camera.setPosition(player.x, player.y, player.z);
  renderer.camera.setRotation(player.yaw, player.pitch);
  renderer.render();
  const frameMs = performance.now() - frameStart;
  renderer.recordFrame(frameMs, dt);
  profiler.record("render", frameMs);
  updatePanel(now);
  updateF3Overlay();
  window.requestAnimationFrame(frame);
}

window.requestAnimationFrame(frame);

if (params.has('diag')) {
  window.setTimeout(() => {
    const payload = {
      gl: renderer.glVersion,
      renderer: renderer.rendererInfo,
      err: renderer.errors,
      center: renderer.centerHex(),
      drawCalls: renderer.stats.drawCalls,
      quads: renderer.stats.quads,
      fps: Number(renderer.stats.fps.toFixed(1)),
    };
    document.title = renderer.errors > 0 ? `DIAG-ERR ${JSON.stringify(payload)}` : `DIAG ${JSON.stringify(payload)}`;
  }, 2500);
}

function showCrashScreen(reportText: string): void {
  if (document.getElementById('crash-screen')) return;
  const root = document.createElement('div');
  root.id = 'crash-screen';
  const title = document.createElement('h1');
  title.textContent = 'MC WORLD 崩溃';
  const pre = document.createElement('pre');
  pre.textContent = reportText;
  const hint = document.createElement('p');
  hint.textContent = '请复制以上诊断信息后重新加载页面。';
  const reload = document.createElement('button');
  reload.textContent = '重新加载';
  reload.addEventListener('click', () => window.location.reload());
  root.append(title, pre, hint, reload);
  document.body.appendChild(root);
}

setSnapshotProvider(() => world.snapshot());
installCrashHandler({
  target: window,
  getState: () => stateMachine.state,
  getContext: () => ({ renderDistance: DEFAULT_SETTINGS.renderDistance, seed: world.seed }),
  onCrash: (report, text) => {
    logger.error('crash', report.message, report);
    showCrashScreen(text);
  },
});

const stats = () => ({
  renderer: { ...renderer.stats },
  world: world.stats(),
  state: stateMachine.state,
});

const mc = {
  world,
  renderer,
  camera: renderer.camera,
  bootMs,
  stats,
  setCamera: (x: number, y: number, z: number, yawDeg: number, pitchDeg: number) => {
    player.x = x;
    player.y = y;
    player.z = z;
    player.yaw = yawDeg;
    player.pitch = Math.max(-89, Math.min(89, pitchDeg));
    renderer.camera.setPosition(x, y, z);
    renderer.camera.setRotation(player.yaw, player.pitch);
    renderer.camera.update();
    return { x, y, z, yaw: player.yaw, pitch: player.pitch };
  },
  renderNow: () => {
    renderer.camera.setPosition(player.x, player.y, player.z);
    renderer.camera.setRotation(player.yaw, player.pitch);
    renderer.render();
    return { ...renderer.stats };
  },
  setGreedy: (enabled: boolean) => {
    renderer.setGreedy(enabled);
    renderer.render();
    return renderer.greedy;
  },
  setF3: (visible: boolean) => {
    setF3Visible(visible);
    return f3Overlay.style.display !== 'none';
  },
  meshStats: () => renderer.getMeshStats(),
  hash: (radius = 2) => world.hash(radius),
  hashValue: (bytes: number[]) => hashBytes(Uint8Array.from(bytes)),
  teleport: (x: number, y: number, z: number) => {
    player.x = x;
    player.y = y;
    player.z = z;
    return { x, y, z };
  },
  setBlock: (x: number, y: number, z: number, id: string) => {
    world.setBlock(x, y, z, id);
    renderer.markChunkDirty(Math.floor(x / 16), Math.floor(z / 16));
    return world.getBlock(x, y, z);
  },
  getBlock: (x: number, y: number, z: number) => world.getBlock(x, y, z),
  gen: (cx: number, cz: number) => world.gen(cx, cz),
  chunkHash: (cx: number, cz: number) => world.chunkHash(cx, cz),
  time: () => world.time,
  fly: (enabled = true) => {
    player.fly = enabled;
    return player.fly;
  },
  setViewDistance: (distance: number) => {
    renderer.setViewDistance(distance);
    return renderer.viewDistance;
  },
  setDebugMode: (mode: string) => renderer.setDebugMode(mode),
  setChunkBorders: (enabled: boolean) => {
    renderer.setChunkBorders(enabled);
    return renderer.chunkBorders;
  },
  getDebugMode: () => renderer.getDebugMode(),
  getVisibleSections: () => renderer.lastVisibleSections.map((entry) => ({ ...entry })),
  markChunkDirty: (cx: number, cz: number) => renderer.markChunkDirty(cx, cz),
  streamChunk: (cx: number, cz: number) => streamer.loadChunkNow(cx, cz),
  removeChunk: (cx: number, cz: number) => streamer.unloadChunk(cx, cz),
  clearChunks: () => {
    streamer.clear();
    return true;
  },
  pendingQueue: () => renderer.getPendingQueue(),
  loadedSectionKeys: () => renderer.getLoadedSectionKeys(),
  streamerStats: () => streamer.stats(),
  loadedChunkKeys: () => streamer.getLoadedChunkKeys(),
  loadedChunkCount: () => streamer.loadedChunks.size,
  ticketStats: () => ({ tickets: tickets.listTickets(), requirements: tickets.requirements().length }),
  tickerStats: () => ({ ticks: worldTicker.tickCount }),
  rebuildDirty: (options?: { maxSections?: number; budgetMs?: number }) => renderer.rebuildDirty(options),
  drainMeshQueue: () => {
    let built = 0;
    while (renderer.stats.meshQueue > 0 && built < 20000) {
      built += renderer.rebuildDirty({ maxSections: 1, budgetMs: 4 }).built;
    }
    return built;
  },
  getSemiOrder: () => renderer.lastSemiOrder.map((entry) => ({ ...entry })),
  setWeather: (weather: 'clear' | 'rain' | 'thunder') => {
    renderer.setWeather(weather);
    return renderer.sky.weather;
  },
  setDayFraction: (fraction: number) => {
    renderer.setDayFraction(fraction);
    return renderer.sky.dayFraction;
  },
  setFly: (enabled = true) => {
    player.fly = enabled;
    return player.fly;
  },
  pointerLocked: () => pointerLocked,
  setMouseLook: (dx: number, dy: number) => {
    const look = applyMouseLook(player.yaw, player.pitch, dx, dy);
    player.yaw = look.yawDeg;
    player.pitch = look.pitchDeg;
    return { yaw: player.yaw, pitch: player.pitch };
  },
  setKey: (code: string, pressed: boolean) => {
    if (pressed) pressedKeys.add(code);
    else pressedKeys.delete(code);
    return pressedKeys.has(code);
  },
  playerState: () => ({ ...player }),
  prewarm: { sections: prewarmSections, bootMs },
  state: () => stateMachine.state,
};

(window as unknown as { mc: typeof mc }).mc = mc;
