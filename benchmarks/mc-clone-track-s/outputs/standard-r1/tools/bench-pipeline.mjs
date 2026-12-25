import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { WorldGenerator } from "../packages/world/src/gen/generator.ts";

const seed = 12345;
const gen = new WorldGenerator(seed, {});
for (let i = 0; i < 4; i++) gen.generateChunk(i, 0);
const singleStart = performance.now();
gen.generateChunk(0, 0);
const singleChunkMs = performance.now() - singleStart;
const singleStageTimings = { ...gen.lastStageTimings };
const singleSequence = gen.lastStageSequence.slice();
const samples = 64;
const start = performance.now();
for (let cz = 0; cz < 8; cz++) {
  for (let cx = 0; cx < 8; cx++) gen.generateChunk(cx, cz);
}
const totalMs = performance.now() - start;
const genMs = totalMs / samples;
const outPath = process.argv[2] ?? "docs/perf/P2-pipeline.json";
mkdirSync(dirname(outPath), { recursive: true });
const report = {
  seed,
  sampleChunks: samples,
  genMs: Number(genMs.toFixed(4)),
  singleChunkMs: Number(singleChunkMs.toFixed(4)),
  sequence: singleSequence,
  timings: singleStageTimings,
  note: "standalone process, default generator options, 4-chunk warmup before timing",
};
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
