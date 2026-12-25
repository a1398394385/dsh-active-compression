import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { WorldGenerator } from "../packages/world/src/gen/generator.ts";
import { buildSectionMesh } from "../packages/render/src/mesher.ts";
import { generateAtlas } from "../packages/render/src/atlas.ts";

const seed = 12345;
const width = 16;
const height = 16;
const sampleChunks = width * height;
const atlas = generateAtlas();

function makeChunkCoords() {
  const coords = [];
  for (let cz = 0; cz < height; cz++) {
    for (let cx = 0; cx < width; cx++) coords.push([cx, cz]);
  }
  return coords;
}
const coords = makeChunkCoords();

function measureGenRun() {
  const generator = new WorldGenerator(seed, {});
  const chunks = [];
  let lightSum = 0;
  const start = performance.now();
  for (const [cx, cz] of coords) {
    chunks.push(generator.generateChunk(cx, cz));
    lightSum += generator.lastStageTimings.LIGHT ?? 0;
  }
  const totalMs = performance.now() - start;
  return { generator, chunks, totalMs, lightAvgMs: lightSum / sampleChunks };
}

function meshChunks(chunks) {
  const chunkMap = new Map(chunks.map((chunk) => [`${chunk.cx},${chunk.cz}`, chunk]));
  const neighborStateAt = (wx, wy, wz) => {
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const chunk = chunkMap.get(`${cx},${cz}`);
    if (!chunk) return 0;
    return chunk.getBlockState(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16);
  };
  const neighborLightAt = (wx, wy, wz) => {
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const chunk = chunkMap.get(`${cx},${cz}`);
    if (!chunk) return { sky: 0, block: 0 };
    const lx = ((wx % 16) + 16) % 16;
    const lz = ((wz % 16) + 16) % 16;
    return {
      sky: chunk.getSkyLight(lx, wy, lz) / 15,
      block: chunk.getBlockLight(lx, wy, lz) / 15,
    };
  };
  let totalMs = 0;
  let surfaceMs = 0;
  let surfaceCount = 0;
  let sections = 0;
  let sampleFaces = 0;
  let sampleQuads = 0;
  for (const chunk of chunks) {
    let topSection = -1;
    for (let si = 23; si >= 0; si--) {
      const section = chunk.sections[si];
      if (section && section.nonAirCount > 0) {
        topSection = si;
        break;
      }
    }
    for (let si = 0; si < 24; si++) {
      const section = chunk.sections[si];
      if (!section || section.nonAirCount === 0) continue;
      const t0 = performance.now();
      const mesh = buildSectionMesh(chunk, si, atlas, {
        includeGeometry: true,
        greedy: true,
        smoothLighting: true,
        neighborStateAt,
        neighborLightAt,
      });
      const dt = performance.now() - t0;
      totalMs += dt;
      sections++;
      sampleFaces += mesh.faces;
      sampleQuads += mesh.quads;
      if (si === topSection) {
        surfaceMs += dt;
        surfaceCount++;
      }
    }
  }
  return {
    totalMs,
    meshAvgMs: totalMs / Math.max(1, sections),
    surfaceMeshMs: surfaceMs / Math.max(1, surfaceCount),
    sections,
    sampleFaces,
    sampleQuads,
  };
}

for (let i = 0; i < 4; i++) {
  const warm = new WorldGenerator(seed, {});
  for (let cz = 0; cz < 4; cz++) for (let cx = 0; cx < 4; cx++) warm.generateChunk(cx, cz);
}
const genRun1 = measureGenRun();
const genRun2 = measureGenRun();
const chunkHash1 = genRun1.generator.chunkHash(0, 0);
const chunkHash2 = genRun2.generator.chunkHash(0, 0);

for (let i = 0; i < 8; i++) {
  const warm = new WorldGenerator(seed, {});
  const chunk = warm.generateChunk(i % 3, Math.floor(i / 3) % 3);
  for (let si = 23; si >= 0; si--) {
    const section = chunk.sections[si];
    if (section && section.nonAirCount > 0) {
      buildSectionMesh(chunk, si, atlas, { includeGeometry: true });
      break;
    }
  }
}
const meshRun1 = meshChunks(genRun1.chunks);
const meshRun2 = meshChunks(genRun2.chunks);

const genMs1 = genRun1.totalMs / sampleChunks;
const genMs2 = genRun2.totalMs / sampleChunks;
const genMs = (genMs1 + genMs2) / 2;
const meshAvgMs1 = meshRun1.meshAvgMs;
const meshAvgMs2 = meshRun2.meshAvgMs;
const meshAvgMs = (meshAvgMs1 + meshAvgMs2) / 2;
const genDiffPct = (Math.abs(genMs1 - genMs2) / Math.max(genMs1, genMs2)) * 100;
const meshDiffPct =
  (Math.abs(meshAvgMs1 - meshAvgMs2) / Math.max(meshAvgMs1, meshAvgMs2)) * 100;
const lightMs = (genRun1.lightAvgMs + genRun2.lightAvgMs) / 2;
const surfaceMeshMs = (meshRun1.surfaceMeshMs + meshRun2.surfaceMeshMs) / 2;
const sampleFaces = meshRun1.sampleFaces;
const sampleQuads = meshRun1.sampleQuads;

const baseline = {
  seed,
  sampleChunks,
  genMs: Number(genMs.toFixed(4)),
  genRunsMs: [Number(genMs1.toFixed(4)), Number(genMs2.toFixed(4))],
  lightMs: Number(lightMs.toFixed(6)),
  meshAvgMs: Number(meshAvgMs.toFixed(4)),
  meshRunsMs: [Number(meshAvgMs1.toFixed(4)), Number(meshAvgMs2.toFixed(4))],
  surfaceMeshMs: Number(surfaceMeshMs.toFixed(4)),
  mergeRatio: Number((sampleQuads / Math.max(1, sampleFaces)).toFixed(4)),
  sampleFaces,
  sampleQuads,
  sections: meshRun1.sections,
  sectionsPerRun: meshRun1.sections,
  repeatability: {
    genDiffPct: Number(genDiffPct.toFixed(3)),
    meshDiffPct: Number(meshDiffPct.toFixed(3)),
    limitPct: 5,
  },
  chunkHash: chunkHash1,
  sameSeedHashMatch: chunkHash1 === chunkHash2,
  renderEnv: process.env.MC_RENDER_ENV ?? "gpu",
  method: "independent Node process without coverage; warmed runs; 16x16 chunks, all non-empty sections (per-section mesh average, not per-chunk)",
};

const outPath = process.argv[2] ?? "docs/perf/P2-baseline.json";
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(baseline, null, 2)}\n`);
console.log(JSON.stringify(baseline));
