import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { WorldGenerator } from "../packages/world/src/gen/generator.ts";
import { generateAtlas } from "../packages/render/src/atlas.ts";
import { buildSectionMesh } from "../packages/render/src/mesher.ts";

const seed = 12345;
const atlas = generateAtlas();
const generator = new WorldGenerator(seed, {});
const chunks = new Map();
for (let cz = -4; cz <= 3; cz++) {
  for (let cx = -4; cx <= 3; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
}
const neighborStateAt = (wx, wy, wz) => {
  const chunk = chunks.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
  if (!chunk) return 0;
  return chunk.getBlockState(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16);
};
const neighborLightAt = (wx, wy, wz) => {
  const chunk = chunks.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
  if (!chunk) return { sky: 0, block: 0 };
  const lx = ((wx % 16) + 16) % 16;
  const lz = ((wz % 16) + 16) % 16;
  return {
    sky: chunk.getSkyLight(lx, wy, lz) / 15,
    block: chunk.getBlockLight(lx, wy, lz) / 15,
  };
};
const sections = [];
for (const chunk of chunks.values()) {
  for (let si = 23; si >= 0; si--) {
    const section = chunk.sections[si];
    if (section && section.nonAirCount > 0) {
      sections.push({ chunk, si });
      break;
    }
  }
  if (sections.length >= 64) break;
}

function measure(smoothLighting, greedy, iterations = 1) {
  let totalMs = 0;
  let plainQuads = 0;
  let greedyQuads = 0;
  let mergedQuads = 0;
  let lightMismatchCount = 0;
  const aoCounts = [0, 0, 0, 0];
  for (let iter = 0; iter < iterations; iter++) {
    for (const item of sections) {
      const t0 = performance.now();
      const mesh = buildSectionMesh(item.chunk, item.si, atlas, {
        greedy,
        smoothLighting,
        neighborStateAt,
        neighborLightAt,
      });
      totalMs += performance.now() - t0;
      if (iter === 0) {
        greedyQuads += mesh.quads;
        plainQuads += mesh.faces;
        mergedQuads += mesh.mergedQuads;
        lightMismatchCount += mesh.lightMismatchCount;
        for (let i = 0; i < 4; i++) aoCounts[i] += mesh.aoCounts[i];
      }
    }
  }
  return {
    meanMs: totalMs / (sections.length * iterations),
    totalMs,
    sections: sections.length,
    plainQuads,
    greedyQuads,
    reductionPct: ((plainQuads - greedyQuads) / Math.max(1, plainQuads)) * 100,
    mergedQuads,
    lightMismatchCount,
    aoCounts,
  };
}

for (let warm = 0; warm < 3; warm++) {
  for (const item of sections) {
    buildSectionMesh(item.chunk, item.si, atlas, {
      greedy: true,
      smoothLighting: true,
      neighborStateAt,
      neighborLightAt,
    });
  }
}
const run1 = measure(true, true, 5);
const plain = measure(true, false, 3);
const flat = measure(false, false, 2);
const run2 = measure(true, true, 5);
const overallMeanMs = (run1.meanMs + run2.meanMs) / 2;
const repeatDiffPct =
  (Math.abs(run1.meanMs - run2.meanMs) / Math.max(run1.meanMs, run2.meanMs)) * 100;
const report = {
  seed,
  sampleSections: sections.length,
  summary: {
    overallMeanMs: Number(overallMeanMs.toFixed(4)),
    meanMsRuns: [Number(run1.meanMs.toFixed(4)), Number(run2.meanMs.toFixed(4))],
    limitMs: 4,
    pass: overallMeanMs <= 4,
  },
  repeatability: { diffPct: Number(repeatDiffPct.toFixed(3)), limitPct: 5 },
  greedy: {
    greedyQuads: run1.greedyQuads,
    plainQuads: plain.plainQuads,
    reductionPct: Number(run1.reductionPct.toFixed(3)),
    mergedQuads: run1.mergedQuads,
    lightMismatchCount: run1.lightMismatchCount,
    pass: run1.greedyQuads < plain.plainQuads && run1.lightMismatchCount === 0,
  },
  ao: {
    aoCounts: run1.aoCounts,
    smoothLighting: true,
    flatLightingMeanMs: Number(flat.meanMs.toFixed(4)),
  },
  renderEnv: process.env.MC_RENDER_ENV ?? "gpu",
  method: "independent Node process without coverage; 64 surface non-empty sections; warmed runs",
};
const outPath = process.argv[2] ?? "docs/perf/P2-023-mesher.json";
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
