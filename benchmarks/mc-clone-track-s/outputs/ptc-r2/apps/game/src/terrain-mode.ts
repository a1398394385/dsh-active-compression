// 地形场景入口：真实生成器/网格/调度器、三通道展示、天空雾与飞行相机验证。

import { WORLD_MIN_Y, blocks } from '@mc/core';
import { FlightController, MeshScheduler, Renderer, createMeshPool, createWorldMeshAccess, type MeshAccess } from '@mc/render';
import { ChunkColumn, ChunkStreamer, TicketManager, WorldGenerator } from '@mc/world';

const bootStart = performance.now();
const bootTimings: Record<string, number> = { moduleStart: 0 };

interface CameraSpec { name: string; x: number; y: number; z: number; targetX: number; targetY: number; targetZ: number; }

const canvas = document.getElementById('game') as HTMLCanvasElement | null;
const hudEl = document.getElementById('hud');
const loadingEl = document.getElementById('loading');
if (!canvas) throw new Error('缺少 #game 画布元素');

const params = new URLSearchParams(window.location.search);
const parityMode = params.get('parity') === '1';
const showcase = params.get('showcase') === '1';
const greedy = params.get('greedy') !== '0';
const smooth = params.get('smooth') !== '0';
const aoEnabled = params.get('ao') !== '0';
const seed = Number(params.get('seed') ?? '42');
let camIndex = Math.max(0, Math.min(5, Number(params.get('cam') ?? '0')));
const autoFlight = params.get('flight') === '1';
const viewDistance = Math.max(1, Number(params.get('view') ?? '8'));
const radius = Math.max(1, Number(params.get('radius') ?? (params.get('view') ? viewDistance : '2')));
const preload = params.get('preload') === '1';

const renderer = new Renderer(canvas, { demo: false });
renderer.setViewDistance(viewDistance);
renderer.setTimeOfDay(Number(params.get('time') ?? '6000'));
const weatherName = params.get('weather');
const rain = params.get('rain') !== null ? Number(params.get('rain')) : weatherName === 'thunder' ? 1 : weatherName === 'rain' ? 0.9 : 0;
const thunder = params.get('thunder') !== null ? Number(params.get('thunder')) : weatherName === 'thunder' ? 1 : 0;
renderer.setWeather(rain, thunder);
renderer.setSkyDimension(params.get('dimension') === 'end' ? 'end' : 'overworld');
if (parityMode) { renderer.setAnimationTime(0); if (hudEl) hudEl.style.display = 'none'; if (loadingEl) loadingEl.remove(); }
bootTimings.rendererMs = +(performance.now() - bootStart).toFixed(2);
const generator = new WorldGenerator(seed);
const chunks = new Map<string, ChunkColumn>();
const access: MeshAccess = createWorldMeshAccess(chunks);
const meshPool = createMeshPool(2048);
const scheduler = new MeshScheduler({
  getChunk: (cx, cz) => chunks.get(`${cx},${cz}`),
  getAccess: () => access,
  onSectionMeshed: (cx, cz, sectionIndex, mesh) => {
    const baseX = cx * 16; const baseZ = cz * 16; const baseY = WORLD_MIN_Y + sectionIndex * 16;
    renderer.setTerrainSection({
      key: `${cx},${cz}#${sectionIndex}`, cx, cz, sectionIndex, mesh,
      bounds: { minX: baseX, maxX: baseX + 16, minY: baseY, maxY: baseY + 16, minZ: baseZ, maxZ: baseZ + 16 },
    });
  },
  onSectionRemoved: (cx, cz, sectionIndex) => { renderer.removeTerrainSection(`${cx},${cz}#${sectionIndex}`); },
  maxSectionsPerFrame: 3,
  timeBudgetMs: 2.5,
  greedy,
  ao: aoEnabled,
  smoothLighting: smooth,
  atlas: renderer.atlas,
  pool: meshPool,
});

function heightAt(x: number, z: number): number {
  const cx = Math.floor(x / 16); const cz = Math.floor(z / 16);
  const chunk = chunks.get(`${cx},${cz}`);
  if (!chunk) return 80;
  const lx = ((x % 16) + 16) % 16; const lz = ((z % 16) + 16) % 16;
  const encoded = chunk.surface[lx + lz * 16] ?? 0;
  return encoded === 0 ? WORLD_MIN_Y : encoded + WORLD_MIN_Y - 1;
}

const tickets = new TicketManager({ radii: { player: radius } });
const streamer = new ChunkStreamer({
  tickets, playerTicketId: 'player', playerLevel: 'FULL', loadBudgetPerFrame: 1,
  loadChunk: (cx, cz) => {
    chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    scheduler.markChunkDirty(cx, cz);
  },
  world: {
    removeChunk: (cx, cz) => {
      chunks.delete(`${cx},${cz}`);
      scheduler.removeChunk(cx, cz);
    },
  },
  renderer,
});

function buildShowcaseChunks(): void {
  const floorState = blocks.stateOf('stone');
  const grassState = blocks.stateOf('grass_block');
  const waterState = blocks.stateOf('water');
  const glassState = blocks.stateOf('glass');
  const leavesState = blocks.stateOf('oak_leaves');
  const plantState = blocks.stateOf('grass');
  const sectionIndex = 5;
  const localYBase = 4;
  const place = (cx: number, cz: number): { chunk: ChunkColumn; section: ReturnType<ChunkColumn['ensureSection']> } => {
    const chunk = new ChunkColumn(cx, cz);
    chunks.set(`${cx},${cz}`, chunk);
    return { chunk, section: chunk.ensureSection(sectionIndex) };
  };
  const c0 = place(0, 0);
  const c1 = place(1, 0);
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    c0.section.setLocal(x, localYBase, z, grassState);
    c0.section.setLocal(x, localYBase - 1, z, floorState);
    c1.section.setLocal(x, localYBase, z, floorState);
    c1.section.setLocal(x, localYBase - 1, z, floorState);
  }
  for (let z = 2; z <= 13; z++) for (let y = localYBase + 1; y <= localYBase + 3; y++) c0.section.setLocal(14, y, z, glassState);
  for (let z = 2; z <= 13; z++) for (let x = 1; x <= 13; x++) for (let y = localYBase + 1; y <= localYBase + 3; y++) {
    c1.section.setLocal(x, y, z, waterState);
  }
  for (let z = 4; z <= 6; z++) for (let x = 3; x <= 5; x++) for (let y = localYBase + 1; y <= localYBase + 2; y++) c0.section.setLocal(x, y, z, leavesState);
  for (const [x, z] of [[8, 11], [9, 12], [7, 12], [7, 5], [8, 4]] as const) c0.section.setLocal(x, localYBase + 1, z, plantState);
  scheduler.markChunkDirty(0, 0);
  scheduler.markChunkDirty(1, 0);
}

const cameras: CameraSpec[] = [];

if (showcase) {
  buildShowcaseChunks();
  cameras.push(
    { name: 'glass', x: 10, y: 22.2, z: 8, targetX: 22, targetY: 22.2, targetZ: 8 },
    { name: 'underwater', x: 22, y: 22.2, z: 8, targetX: 22, targetY: 28.5, targetZ: 8 },
  );
} else if (parityMode) {
  for (let cz = 0; cz < 5; cz++) for (let cx = 0; cx < 5; cx++) {
    chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
    scheduler.markChunkDirty(cx, cz);
  }
  const defs: Array<Omit<CameraSpec, 'y' | 'targetY'> & { height: number; targetHeight: number }> = [
    { name: 'spawn-island', x: 8, z: 8, targetX: 40, targetZ: 40, height: 14, targetHeight: 2 },
    { name: 'spawn-seed12345', x: 24, z: 24, targetX: 48, targetZ: 48, height: 3.5, targetHeight: 2 },
    { name: 'cam-forest', x: 56, z: 56, targetX: 24, targetZ: 24, height: 10, targetHeight: 2 },
    { name: 'canyon', x: 68, z: 40, targetX: 32, targetZ: 40, height: 8, targetHeight: 1 },
    { name: 'third-person', x: 16, z: 60, targetX: 40, targetZ: 36, height: 18, targetHeight: 2 },
    { name: 'ao-corner', x: 36, z: 36, targetX: 52, targetZ: 52, height: 4, targetHeight: 1 },
  ];
  for (const def of defs) {
    cameras.push({ name: def.name, x: def.x, y: heightAt(Math.floor(def.x), Math.floor(def.z)) + def.height, z: def.z, targetX: def.targetX, targetY: heightAt(def.targetX, def.targetZ) + def.targetHeight, targetZ: def.targetZ });
  }
  if (preload) {
    while (scheduler.stats.meshQueue > 0) scheduler.rebuildDirty();
  }
} else {
  streamer.prewarmSpawn(8, 8);
  bootTimings.generatedMs = +(performance.now() - bootStart).toFixed(2);
  if (preload) { while (scheduler.stats.meshQueue > 0 && scheduler.stats.builtSections < 1000) scheduler.rebuildDirty(); }
  bootTimings.preloadedMs = +(performance.now() - bootStart).toFixed(2);
  cameras.push({ name: 'flight', x: 8, y: heightAt(8, 8) + 12, z: 8, targetX: 32, targetY: heightAt(32, 8) + 6, targetZ: 8 });
}

let activeCamera = cameras[camIndex] ?? cameras[0]!;
function applyCamera(): void {
  activeCamera = cameras[camIndex] ?? cameras[0]!;
  renderer.setCameraPosition(activeCamera.x, activeCamera.y, activeCamera.z);
  renderer.setCameraTarget(activeCamera.targetX, activeCamera.targetY, activeCamera.targetZ);
}
applyCamera();

const controller = new FlightController();
controller.setPosition(cameras[0]!.x, heightAt(Math.floor(cameras[0]!.x), Math.floor(cameras[0]!.z)) + 12, cameras[0]!.z);
const manualFlight = !parityMode && !showcase && !autoFlight;
const manualStart = { x: controller.x, z: controller.z };
const manualStats = { minY: Infinity, maxY: -Infinity, minClearance: Infinity, updates: 0 };
if (manualFlight) {
  window.addEventListener('keydown', (event) => {
    controller.setKey(event.code, true);
    if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
  });
  window.addEventListener('keyup', (event) => { controller.setKey(event.code, false); });
  canvas.addEventListener('click', () => { if (document.pointerLockElement !== canvas) void canvas.requestPointerLock(); });
  document.addEventListener('pointerlockchange', () => { controller.pointerLocked = document.pointerLockElement === canvas; });
  document.addEventListener('mousemove', (event) => {
    if (document.pointerLockElement !== canvas) return;
    controller.addMouseDelta(event.movementX, event.movementY, 0.15);
    renderer.setCameraAngles(controller.yaw, controller.pitch);
  });
  window.addEventListener('blur', () => controller.clearKeys());
}

const flight = {
  active: autoFlight && !parityMode,
  speed: 12,
  x: 8, z: 8, startX: 8, elapsedMs: 0, displacement: 0,
  maxQueue: 0, maxLastMeshMs: 0, maxMeshCpuMs: 0, maxUploadMs: 0, maxLoadedChunks: 0, samples: [] as Array<{ t: number; queue: number; meshMs: number; loaded: number }>,
};
let ready = false;
let frames = 0;
let lastTimestamp = 0;
let sampleAccumulator = 0;
const warmupQueueHistory: number[] = [];
const frameTimes: number[] = [];
const workTimes: number[] = [];
let unloadedSinceTrim = 0;
let meshCatchup = preload && !parityMode;
if (meshCatchup && scheduler.stats.meshQueue > 0) scheduler.setBudget(16, 5.5);

function handleResize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.resize(Math.max(1, Math.floor(window.innerWidth * dpr)), Math.max(1, Math.floor(window.innerHeight * dpr)));
}
window.addEventListener('resize', handleResize);
handleResize();

function updateHud(): void {
  if (!hudEl || parityMode) return;
  hudEl.textContent = `Quads: ${renderer.stats.quads} Draw: ${renderer.stats.drawCalls} Tris: ${renderer.stats.triangles} Queue: ${renderer.stats.meshQueue} Mesh: ${scheduler.stats.lastMeshMs.toFixed(2)}ms`;
}

function frame(timestamp: number): void {
  const workStart = performance.now();
  const trimAfterUpdate = (): void => {
    unloadedSinceTrim += streamer.stats.unloadedThisFrame;
    if (unloadedSinceTrim >= 20) { generator.trimCaches(); unloadedSinceTrim = 0; }
  };
  const dt = lastTimestamp > 0 ? Math.min(100, timestamp - lastTimestamp) : 16.67;
  lastTimestamp = timestamp;
  if (manualFlight && ready) {
    controller.update(dt / 1000);
    const ground = heightAt(Math.floor(controller.x), Math.floor(controller.z));
    if (controller.y < ground + 2) controller.y = ground + 2;
    manualStats.minY = Math.min(manualStats.minY, controller.y);
    manualStats.maxY = Math.max(manualStats.maxY, controller.y);
    manualStats.minClearance = Math.min(manualStats.minClearance, controller.y - (ground + 2));
    manualStats.updates++;
    streamer.updatePlayerPosition(controller.x, controller.z);
    streamer.update(1);
    trimAfterUpdate();
    renderer.setCameraPosition(controller.x, controller.y, controller.z);
    renderer.setCameraAngles(controller.yaw, controller.pitch);
    frameTimes.push(dt);
    if (frameTimes.length > 2400) frameTimes.shift();
  }
  if (flight.active && ready) {
    flight.elapsedMs += dt;
    flight.x += flight.speed * dt / 1000;
    flight.displacement = flight.x - flight.startX;
    streamer.updatePlayerPosition(flight.x, flight.z);
    streamer.update(1);
    trimAfterUpdate();
    const ground = heightAt(Math.floor(flight.x), Math.floor(flight.z));
    renderer.setCameraPosition(flight.x, ground + 10, flight.z);
    renderer.setCameraTarget(flight.x + 24, heightAt(Math.floor(flight.x + 24), flight.z) + 4, flight.z);
  }
  scheduler.rebuildDirty();
  if (meshCatchup && scheduler.stats.meshQueue === 0) { scheduler.setBudget(3, 2.5); meshCatchup = false; }
  renderer.stats.meshQueue = scheduler.stats.meshQueue;
  renderer.stats.lastMeshMs = scheduler.stats.lastMeshMs;
  renderer.render(timestamp);
  frames++;
  workTimes.push(performance.now() - workStart);
  if (workTimes.length > 2400) workTimes.shift();
  if (!ready) warmupQueueHistory.push(scheduler.stats.meshQueue);
  updateHud();
  if (flight.active && ready) {
    flight.maxQueue = Math.max(flight.maxQueue, scheduler.stats.meshQueue);
    flight.maxLastMeshMs = Math.max(flight.maxLastMeshMs, scheduler.stats.lastMeshMs);
    flight.maxMeshCpuMs = Math.max(flight.maxMeshCpuMs, scheduler.stats.lastMeshCpuMs);
    flight.maxUploadMs = Math.max(flight.maxUploadMs, scheduler.stats.lastUploadMs);
    flight.maxLoadedChunks = Math.max(flight.maxLoadedChunks, chunks.size);
    sampleAccumulator += dt;
    if (sampleAccumulator >= 250) {
      sampleAccumulator = 0;
      flight.samples.push({ t: Math.round(flight.elapsedMs), queue: scheduler.stats.meshQueue, meshMs: +scheduler.stats.lastMeshMs.toFixed(3), loaded: chunks.size });
      if (flight.samples.length > 400) flight.samples.shift();
    }
  }
  if (!ready && frames >= 2 && (scheduler.stats.meshQueue === 0 || (preload && !parityMode && scheduler.stats.builtSections >= 1000))) {
    ready = true;
    bootTimings.readyMs = +(performance.now() - bootStart).toFixed(2);
    if (loadingEl) loadingEl.classList.add('hidden');
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const api = {
  renderer, scheduler, streamer, tickets, cameras, controller,
  get ready() { return ready; },
  state: () => (ready ? 'Playing' : 'Loading'),
  stats: () => ({ ...renderer.stats, loadedChunks: chunks.size }),
  quadTotals: () => renderer.terrainQuadTotals(),
  camera: () => activeCamera,
  setCamera: (index: number) => { camIndex = Math.max(0, Math.min(cameras.length - 1, index)); applyCamera(); },
  setCameraPose: (x: number, y: number, z: number, targetX: number, targetY: number, targetZ: number) => {
    renderer.setCameraPosition(x, y, z); renderer.setCameraTarget(targetX, targetY, targetZ);
  },
  setCameraAngles: (yaw: number, pitch: number) => { renderer.setCameraAngles(yaw, pitch); },
  skyInfo: () => renderer.skyInfo(),
  setTimeOfDay: (ticks: number) => renderer.setTimeOfDay(ticks),
  setWeather: (r: number, t = 0) => renderer.setWeather(r, t),
  setSkyDimension: (dimension: 'overworld' | 'end') => renderer.setSkyDimension(dimension),
  setDebugMode: (mode: unknown) => renderer.setDebugMode(mode),
  debugMode: () => renderer.debugModeValue(),
  setChunkBorders: (enabled: boolean) => renderer.setChunkBorders(enabled),
  workTimes,
  bootTimings: () => ({ ...bootTimings }),
  chunks: () => chunks.size,
  warmupQueueHistory,
  frameTimes,
  flight,
  stopFlight: () => { flight.active = false; },
  startFlight: () => { flight.active = true; },
  manualFlight, manualStart, manualStats,
  seed, greedy, smooth, ao: aoEnabled, parityMode, showcase, preload, viewDistance,
  frames: () => frames,
};
(window as unknown as { mc: typeof api }).mc = api;