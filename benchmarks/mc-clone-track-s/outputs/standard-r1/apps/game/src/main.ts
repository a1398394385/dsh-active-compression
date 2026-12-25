import {
  FixedTickLoop,
  GameStateMachine,
  Profiler,
  WORLD_MIN_Y,
  blocks,
  install,
  setSnapshotProvider,
  type CrashEventTarget,
} from "@mc/core";
import { hashBytes, hashStrings, hashUint32 } from "@mc/math";
import {
  Camera,
  FlightController,
  MeshScheduler,
  Renderer,
  buildSectionMesh,
  generateAtlas,
  type MeshData,
} from "@mc/render";
import { createProfilerPanel } from "@mc/ui";
import {
  BiomeSource,
  ChunkStreamer,
  TicketManager,
  World,
  WorldGenerator,
  type ChunkColumn,
} from "@mc/world";
import { createCrashScreen } from "./crash-screen";

const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) throw new Error("缺少 #game canvas");
const loading = document.getElementById("loading");
const hud = document.getElementById("hud");
const params = new URLSearchParams(window.location.search);
const bootStart = performance.now();
const seedParam = Number(params.get("seed") ?? "20260101");
const worldSeed = Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) : 20260101;

const renderer = new Renderer(canvas);
const atlas = generateAtlas();
const camera = new Camera({ x: 8, y: 90, z: 8 }, 35, 18, 16 / 9);
const flight = new FlightController();
let flightDirty = false;
let pointerLocked = false;
function parseSkyTime(): number {
  const raw = params.get("time");
  if (!raw) return 6000;
  if (raw === "day" || raw === "noon") return 6000;
  if (raw === "sunrise" || raw === "dawn") return 0;
  if (raw === "sunset" || raw === "dusk") return 12000;
  if (raw === "night" || raw === "midnight") return 18000;
  const value = Number(raw);
  return Number.isFinite(value) ? value : 6000;
}
renderer.setSky({
  dayTime: parseSkyTime(),
  weather: (params.get("weather") as "clear" | "rain" | "thunder" | null) ?? "clear",
  dimension: (params.get("dim") as "overworld" | "end" | "nether" | null) ?? "overworld",
  seed: 12345,
});
const renderDistanceParam = Number(params.get("rd") ?? "8");
renderer.setRenderDistance(Number.isFinite(renderDistanceParam) ? renderDistanceParam : 8);
renderer.setDebugMode(params.get("debug") ?? "off");
renderer.setChunkBorders(params.get("borders") === "1");
const greedyMeshing = params.get("greedy") !== "0";
const smoothLighting = params.get("smooth") !== "0";
const world = new World(worldSeed);
const biomeSource = new BiomeSource(12345);
const player = { x: 0, y: 65, z: 0, flying: false };
const stateMachine = new GameStateMachine();
const profiler = new Profiler();
const crashScreen = createCrashScreen();
const tickLoop = new FixedTickLoop({
  onTick: () => {
    world.tick(1);
  },
});

stateMachine.transition("Menu");
stateMachine.transition("Loading");

function syncHud(cssWidth: number, cssHeight: number, dpr: number): void {
  if (!hud) return;
  hud.style.width = `${cssWidth}px`;
  hud.style.height = `${cssHeight}px`;
  hud.dataset.dpr = String(dpr);
  hud.dataset.canvasWidth = String(renderer.canvas.width);
  hud.dataset.canvasHeight = String(renderer.canvas.height);
}

function applyResize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssWidth = Math.max(1, window.innerWidth);
  const cssHeight = Math.max(1, window.innerHeight);
  const width = Math.max(1, Math.floor(cssWidth * dpr));
  const height = Math.max(1, Math.floor(cssHeight * dpr));
  renderer.resize(width, height);
  camera.setViewport(width, height);
  syncHud(cssWidth, cssHeight, dpr);
}

applyResize();
window.addEventListener("resize", applyResize);

const WINDOW_RADIUS = 2;
const SECTIONS_PER_CHUNK = 2;
const generator = new WorldGenerator(worldSeed);
const chunkMap = new Map<string, ChunkColumn>();
const tickets = new TicketManager();
let flightMode = params.get("flight") === "1";
let flightStartedAt = 0;
let maxMeshMsSeen = 0;
let maxBuildMs = 0;
let maxUploadMs = 0;
let maxMeshTarget: { cx: number; cz: number; si: number; build: number; upload: number; total: number } | null = null;

function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function topSectionIndices(chunk: ChunkColumn): number[] {
  const result: number[] = [];
  for (let si = 23; si >= 0 && result.length < SECTIONS_PER_CHUNK; si--) {
    const section = chunk.sections[si];
    if (section && section.nonAirCount > 0) result.push(si);
  }
  return result;
}

const neighborStateAt = (wx: number, wy: number, wz: number): number => {
  const chunk = chunkMap.get(chunkKey(Math.floor(wx / 16), Math.floor(wz / 16)));
  if (!chunk) return 0;
  const lx = ((wx % 16) + 16) % 16;
  const lz = ((wz % 16) + 16) % 16;
  return chunk.getBlockState(lx, wy, lz);
};

const neighborLightAt = (
  wx: number,
  wy: number,
  wz: number,
): { sky: number; block: number } => {
  const chunk = chunkMap.get(chunkKey(Math.floor(wx / 16), Math.floor(wz / 16)));
  if (!chunk) return { sky: 0, block: 0 };
  const lx = ((wx % 16) + 16) % 16;
  const lz = ((wz % 16) + 16) % 16;
  return {
    sky: chunk.getSkyLight(lx, wy, lz) / 15,
    block: chunk.getBlockLight(lx, wy, lz) / 15,
  };
};

const buildSection = (cx: number, cz: number, sectionIndex: number): MeshData | null => {
  const chunk = chunkMap.get(chunkKey(cx, cz));
  if (!chunk) return null;
  const section = chunk.sections[sectionIndex];
  if (!section || section.nonAirCount === 0) return null;
  const t0 = performance.now();
  const mesh = buildSectionMesh(chunk, sectionIndex, atlas, {
    greedy: greedyMeshing,
    smoothLighting,
    neighborStateAt,
    neighborLightAt,
  });
  const dt = performance.now() - t0;
  if (dt > maxBuildMs) {
    maxBuildMs = dt;
    maxMeshTarget = { cx, cz, si: sectionIndex, build: dt, upload: maxMeshTarget?.upload ?? 0, total: dt };
  }
  return mesh;
};

const scheduler = new MeshScheduler({
  maxSectionsPerFrame: 1,
  maxMsPerFrame: 4,
  buildSection,
  uploadSection: (cx, cz, si, mesh) => {
    const t0 = performance.now();
    renderer.setSectionMesh(cx, cz, si, mesh);
    const dt = performance.now() - t0;
    if (dt > maxUploadMs) maxUploadMs = dt;
    if (maxMeshTarget && maxMeshTarget.cx === cx && maxMeshTarget.cz === cz && maxMeshTarget.si === si) {
      maxMeshTarget.upload = dt;
      maxMeshTarget.total = maxMeshTarget.build + dt;
    }
  },
  removeChunk: (cx, cz) => renderer.removeChunk(cx, cz),
});

const streamer = new ChunkStreamer<ChunkColumn>({
  tickets,
  maxChunksPerFrame: 1,
  playerTicketId: "player",
  playerRadiusChunks: WINDOW_RADIUS,
  loadChunk: (cx, cz) => {
    const chunk = generator.generateChunk(cx, cz);
    chunkMap.set(chunkKey(cx, cz), chunk);
    const sections = topSectionIndices(chunk);
    if (sections.length > 0) scheduler.markChunkDirty(cx, cz, sections);
    return chunk;
  },
  sectionCountFor: (chunk) => topSectionIndices(chunk).length,
  worldRemoveChunk: (cx, cz) => {
    world.removeChunk(cx, cz);
  },
  rendererRemoveChunk: (cx, cz) => {
    scheduler.removeChunk(cx, cz);
    renderer.removeChunk(cx, cz);
  },
  onUnload: (cx, cz) => {
    chunkMap.delete(chunkKey(cx, cz));
  },
});

function initializeInitialChunks(): void {
  streamer.warmupSpawn();
  const center = chunkMap.get("0,0");
  let topAtCenter = 64;
  if (center) {
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const raw = center.surface[(lz << 4) | lx] ?? 0;
        const topY = raw === 0 ? WORLD_MIN_Y : raw - 1 + WORLD_MIN_Y;
        if (topY > topAtCenter) topAtCenter = topY;
      }
    }
  }
  if (params.get("demo") === "glass" && center) {
    const baseY = topAtCenter + 2;
    const glassState = blocks.defaultState("glass");
    const waterState = blocks.defaultState("water");
    const dirty = new Set<number>();
    for (let x = 6; x <= 10; x++) {
      for (let y = baseY; y <= baseY + 2; y++) {
        center.setBlockStateRaw(x, y, 10, glassState);
        dirty.add(Math.floor((y - WORLD_MIN_Y) / 16));
        for (let z = 11; z <= 13; z++) {
          center.setBlockStateRaw(x, y, z, waterState);
          dirty.add(Math.floor((y - WORLD_MIN_Y) / 16));
        }
      }
    }
    scheduler.markChunkDirty(0, 0, [...dirty]);
    camera.setPose({ x: 8, y: baseY + 1, z: 4 }, 0, 0);
  } else if (params.get("demo") === "water" && center) {
    const baseY = topAtCenter + 2;
    const stoneState = blocks.defaultState("stone");
    const glassState = blocks.defaultState("glass");
    const waterState = blocks.defaultState("water");
    const dirty = new Set<number>();
    const markY = (y: number) => dirty.add(Math.floor((y - WORLD_MIN_Y) / 16));
    for (let x = 2; x <= 14; x++) {
      for (let z = 2; z <= 14; z++) {
        center.setBlockStateRaw(x, baseY - 1, z, stoneState);
        markY(baseY - 1);
        const edge = x === 2 || x === 14 || z === 2 || z === 14;
        for (let y = baseY; y <= baseY + 5; y++) {
          markY(y);
          if (edge) {
            center.setBlockStateRaw(x, y, z, y === baseY + 5 ? glassState : stoneState);
          } else if (y <= baseY + 4) {
            center.setBlockStateRaw(x, y, z, waterState);
          }
        }
      }
    }
    scheduler.markChunkDirty(0, 0, [...dirty]);
    camera.setPose({ x: 8, y: baseY + 1.2, z: 8 }, 35, -22);
  } else {
    camera.setPose({ x: 8, y: topAtCenter + 4, z: 8 }, camera.yaw, camera.pitch);
  }
  player.x = camera.position.x;
  player.y = camera.position.y;
  player.z = camera.position.z;
  flight.setPosition(camera.position.x, camera.position.y, camera.position.z);
  flight.setYawPitch(camera.yaw, camera.pitch);
}

initializeInitialChunks();
while (scheduler.meshQueue > 0) scheduler.rebuildDirty();
renderer.stats.meshQueue = scheduler.meshQueue;
renderer.stats.lastMeshMs = scheduler.lastMeshMs;

stateMachine.transition("Playing");
const bootMs = performance.now() - bootStart;
if (loading) {
  loading.classList.add("hidden");
  window.setTimeout(() => loading.remove(), 600);
}

setSnapshotProvider(() => ({
  world: world.snapshot(),
  state: stateMachine.state,
  renderer: renderer.getRenderInfo(),
  stats: { ...renderer.stats },
}));
install(window as unknown as CrashEventTarget, {
  state: () => stateMachine.state,
  context: () => ({ where: "window", renderDistance: 8 }),
  onCrash: (report) => {
    console.error(`[CrashHandler] ${report.message}`);
    crashScreen.show(report);
  },
});

const profilerPanel = params.get("ui") === "profiler" ? createProfilerPanel() : null;
if (profilerPanel) document.body.appendChild(profilerPanel.element);

const f3Overlay = document.createElement("div");
f3Overlay.id = "f3-overlay";
f3Overlay.style.cssText =
  "position:fixed;left:12px;top:12px;z-index:25;display:none;padding:8px 12px;border-radius:6px;" +
  "background:rgba(8,12,18,0.78);color:#d7e3f0;font:12px/1.55 ui-monospace,Menlo,Consolas,monospace;" +
  "pointer-events:none;white-space:pre;";
document.body.appendChild(f3Overlay);
let f3Visible = params.get("ui") === "f3";
function updateF3(): void {
  if (!f3Visible) {
    f3Overlay.style.display = "none";
    return;
  }
  f3Overlay.style.display = "block";
  const bx = Math.floor(player.x);
  const bz = Math.floor(player.z);
  const biome = biomeSource.biomeName(biomeSource.biomeAt(bx, bz));
  f3Overlay.textContent =
    `F3  x ${player.x.toFixed(1)} y ${player.y.toFixed(1)} z ${player.z.toFixed(1)}\n` +
    `biome ${biome}\n` +
    `Quads: ${renderer.stats.quads} Draw: ${renderer.stats.drawCalls} Tris: ${renderer.stats.triangles}\n` +
    `MeshQueue: ${renderer.stats.meshQueue} LastMesh: ${renderer.stats.lastMeshMs.toFixed(2)}ms`;
}
updateF3();
const MOVE_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
]);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.pointerLockElement === canvas) {
    document.exitPointerLock();
    return;
  }
  if (event.key === "F3") {
    event.preventDefault();
    f3Visible = !f3Visible;
    updateF3();
  } else if (event.code === "ArrowLeft") {
    event.preventDefault();
    flight.setYawPitch(flight.yaw - 15, flight.pitch);
    flightDirty = true;
    updateF3();
  } else if (event.code === "ArrowRight") {
    event.preventDefault();
    flight.setYawPitch(flight.yaw + 15, flight.pitch);
    flightDirty = true;
    updateF3();
  } else if (event.code === "ArrowUp") {
    event.preventDefault();
    flight.setYawPitch(flight.yaw, flight.pitch + 10);
    flightDirty = true;
    updateF3();
  } else if (event.code === "ArrowDown") {
    event.preventDefault();
    flight.setYawPitch(flight.yaw, flight.pitch - 10);
    flightDirty = true;
    updateF3();
  } else if (MOVE_KEYS.has(event.code)) {
    if (event.code === "Space") event.preventDefault();
    flight.setKey(event.code, true, performance.now());
    flightDirty = true;
  }
});
window.addEventListener("keyup", (event) => {
  if (!MOVE_KEYS.has(event.code)) return;
  flight.setKey(event.code, false, performance.now());
  flightDirty = true;
});
window.addEventListener("blur", () => {
  flight.clearKeys();
  flightDirty = true;
});
let dragging = false;
let lastMouseX = 0;
let lastMouseY = 0;
canvas.addEventListener("click", () => {
  if (document.pointerLockElement !== canvas && typeof canvas.requestPointerLock === "function") {
    canvas.requestPointerLock();
  }
});
document.addEventListener("pointerlockchange", () => {
  pointerLocked = document.pointerLockElement === canvas;
});
canvas.addEventListener("mousedown", (event) => {
  dragging = true;
  lastMouseX = event.clientX;
  lastMouseY = event.clientY;
});
window.addEventListener("mouseup", () => {
  dragging = false;
});
window.addEventListener("mousemove", (event) => {
  if (pointerLocked) {
    flight.handleMouseDelta(event.movementX, event.movementY);
    flightDirty = true;
    updateF3();
    return;
  }
  if (!dragging) return;
  const dx = event.clientX - lastMouseX;
  const dy = event.clientY - lastMouseY;
  lastMouseX = event.clientX;
  lastMouseY = event.clientY;
  flight.handleMouseDelta(dx, dy, 0.25);
  flightDirty = true;
  updateF3();
});

if (params.get("diag") === "1") {
  window.setTimeout(() => {
    const info = renderer.getRenderInfo();
    const err = renderer.check("diag") + renderer.stats.errors;
    const payload = {
      gl: info.version,
      err,
      center: { x: 0, y: 64, z: 0, block: world.getBlock(0, 64, 0) },
      drawCalls: renderer.stats.drawCalls,
      quads: renderer.stats.quads,
    };
    document.title =
      err === 0 ? `DIAG ${JSON.stringify(payload)}` : `DIAG-ERR ${JSON.stringify(payload)}`;
  }, 2500);
}

let lastFrame = performance.now();
let lastPanelUpdate = 0;
let lastF3Update = 0;
function frame(now: number): void {
  const dt = now - lastFrame;
  lastFrame = now;
  tickLoop.update(dt);
  if (flightMode && flightStartedAt === 0) flightStartedAt = now;
  const dtSec = Math.min(0.1, Math.max(0, dt / 1000));
  const moved = flight.step(dtSec);
  const positionChanged =
    moved.x !== camera.position.x ||
    moved.y !== camera.position.y ||
    moved.z !== camera.position.z ||
    flight.yaw !== camera.yaw ||
    flight.pitch !== camera.pitch;
  if (positionChanged || flightDirty) {
    camera.position.x = moved.x;
    camera.position.y = moved.y;
    camera.position.z = moved.z;
    camera.yaw = flight.yaw;
    camera.pitch = flight.pitch;
    camera.update();
    player.x = moved.x;
    player.y = moved.y;
    player.z = moved.z;
    flightDirty = false;
  }
  streamer.setPlayerPosition(camera.position.x, camera.position.z);
  streamer.step();
  scheduler.rebuildDirty();
  if (scheduler.lastBuiltSections > 0 && scheduler.lastMeshMs > maxMeshMsSeen) {
    maxMeshMsSeen = scheduler.lastMeshMs;
  }
  renderer.stats.meshQueue = scheduler.meshQueue;
  renderer.stats.lastMeshMs = scheduler.lastMeshMs;
  const t0 = performance.now();
  renderer.render(now, tickLoop.alpha, camera);
  profiler.record("render", performance.now() - t0);
  if (profilerPanel && now - lastPanelUpdate >= 250) {
    lastPanelUpdate = now;
    const memory = (
      performance as unknown as { memory?: { usedJSHeapSize?: number } }
    ).memory?.usedJSHeapSize;
    profilerPanel.update({
      fps: renderer.stats.fps,
      frameMs: renderer.stats.frameMs,
      p95Ms: renderer.stats.p95Ms,
      frames: renderer.stats.frames,
      chunks: chunkMap.size,
      entities: 0,
      meshQueue: renderer.stats.meshQueue,
      memoryMB: typeof memory === "number" ? memory / 1048576 : 0,
    });
  }
  if (f3Visible && now - lastF3Update >= 100) {
    lastF3Update = now;
    updateF3();
  }
  window.requestAnimationFrame(frame);
}
window.requestAnimationFrame(frame);

const mc = {
  world,
  renderer,
  stats: renderer.stats,
  state: () => stateMachine.state,
  hash: (n = 2) => hashUint32(0x4d43434c, n >>> 0),
  teleport: (x: number, y: number, z: number) => {
    player.x = x;
    player.y = y;
    player.z = z;
    camera.setPose({ x, y, z }, camera.yaw, camera.pitch);
    flight.setPosition(x, y, z);
    flight.setYawPitch(camera.yaw, camera.pitch);
    streamer.setPlayerPosition(x, z);
    updateF3();
    return { ...player };
  },
  setBlock: (x: number, y: number, z: number, id: string) => world.setBlock(x, y, z, id),
  getBlock: (x: number, y: number, z: number) => world.getBlock(x, y, z),
  gen: (radius = 0) => world.gen(radius),
  chunkHash: (cx = 0, cz = 0) => world.chunkHash(cx, cz),
  time: () => world.getTime(),
  fly: (enabled = true) => {
    player.flying = Boolean(enabled);
    return player.flying;
  },
  camera,
  flight,
  setView: (yaw: number, pitch: number) => {
    camera.yaw = yaw;
    camera.pitch = Math.max(-89, Math.min(89, pitch));
    flight.setYawPitch(camera.yaw, camera.pitch);
    camera.update();
    updateF3();
    return { yaw: camera.yaw, pitch: camera.pitch };
  },
  setPose: (x: number, y: number, z: number, yaw: number, pitch: number) => {
    camera.setPose({ x, y, z }, yaw, Math.max(-89, Math.min(89, pitch)));
    flight.setPosition(x, y, z);
    flight.setYawPitch(camera.yaw, camera.pitch);
    player.x = x;
    player.y = y;
    player.z = z;
    streamer.setPlayerPosition(x, z);
    updateF3();
    return { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: camera.yaw, pitch: camera.pitch };
  },
  setKey: (code: string, down: boolean) => {
    flight.setKey(code, down, performance.now());
    flightDirty = true;
    return flight.activeKeyCount();
  },
  pointerLocked: () => pointerLocked,
  requestPointerLock: () => {
    if (typeof canvas.requestPointerLock === "function") canvas.requestPointerLock();
  },
  releasePointerLock: () => {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  },
  rendererOptions: () => ({
    greedy: greedyMeshing,
    smoothLighting,
    renderDistance: renderer.renderDistance,
    sky: renderer.skyState,
    worldSeed,
  }),
  bootMs: () => bootMs,
  setDebugMode: (mode: string) => {
    const value = renderer.setDebugMode(mode);
    updateF3();
    return value;
  },
  setChunkBorders: (enabled: boolean) => {
    const value = renderer.setChunkBorders(enabled);
    updateF3();
    return value;
  },
  debugState: () => renderer.debugState(),
  startFlight: () => {
    flightMode = true;
    flightStartedAt = performance.now();
    maxMeshMsSeen = 0;
    maxBuildMs = 0;
    maxUploadMs = 0;
    maxMeshTarget = null;
    flight.setKey("KeyW", true, performance.now());
    return flightMode;
  },
  stopFlight: () => {
    flightMode = false;
    flight.setKey("KeyW", false, performance.now());
    return flightMode;
  },
  streamingStats: () => ({
    loadedChunks: streamer.loadedChunks,
    pendingChunkGen: streamer.pendingCount,
    meshQueue: renderer.stats.meshQueue,
    lastMeshMs: scheduler.lastMeshMs,
    maxMeshMsSeen,
    maxBuildMs,
    maxUploadMs,
    maxMeshTarget,
    gpuSections: streamer.gpuSections,
    rendererSections: renderer.getSectionKeys().length,
    sections: renderer.getSectionKeys().length,
    unloads: streamer.stats.unloads,
    worldRemoved: streamer.stats.worldRemoved,
    rendererRemoved: streamer.stats.rendererRemoved,
    position: { ...camera.position },
    bootMs,
  }),
  biome: () =>
    biomeSource.biomeName(biomeSource.biomeAt(Math.floor(player.x), Math.floor(player.z))),
  biomeAt: (x: number, z: number) =>
    biomeSource.biomeName(biomeSource.biomeAt(Math.floor(x), Math.floor(z))),
  hashBytes: (bytes: number[]) => hashBytes(bytes),
  hashUint32: (...values: number[]) => hashUint32(...values),
  hashStrings: (...parts: string[]) => hashStrings(...parts),
};
(window as unknown as { mc: typeof mc }).mc = mc;
