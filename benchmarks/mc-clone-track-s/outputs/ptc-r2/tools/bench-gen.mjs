import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { WorldGenerator } from '../packages/world/src/gen/generator.ts';
import { meshChunkSection, createWorldMeshAccess } from '../packages/render/src/mesher.ts';
import { getDefaultAtlas } from '../packages/render/src/atlas.ts';

const SEED = 20261225;
const SIZE = 16;
const requested = [];
for (let cz = 0; cz < SIZE; cz++) for (let cx = 0; cx < SIZE; cx++) requested.push([cx, cz]);

const generator = new WorldGenerator(SEED);
// 显式热身前导：预热本进程结构/特征/高度缓存与 JIT。
for (const [cx, cz] of requested) generator.generateChunk(cx, cz);

function timeGenerationPass() {
  let totalMs = 0; let lightMs = 0;
  for (const [cx, cz] of requested) {
    const started = performance.now();
    generator.generateChunk(cx, cz);
    const elapsed = performance.now() - started;
    totalMs += elapsed;
    const timings = generator.lastStageTimings();
    lightMs += (timings.INITIALIZE_LIGHT ?? 0) + (timings.LIGHT ?? 0);
  }
  return { totalMs, avgMs: totalMs / requested.length, lightAvgMs: lightMs / requested.length };
}

const pass1 = timeGenerationPass();
const pass2 = timeGenerationPass();
const repeatDiffPct = Math.abs(pass1.avgMs - pass2.avgMs) / Math.max(pass1.avgMs, pass2.avgMs) * 100;
const genMs = (pass1.avgMs + pass2.avgMs) / 2;
const lightMs = (pass1.lightAvgMs + pass2.lightAvgMs) / 2;

// 确定性哈希（不同实例、异种子）
const hashA = new WorldGenerator(SEED).generateChunk(0, 0).hash();
const hashB = new WorldGenerator(SEED).generateChunk(0, 0).hash();
const hashOther = new WorldGenerator(SEED + 1).generateChunk(0, 0).hash();

// 网格基准：8×8 区块（64 区块）内的全部非空 section（含平滑光照与 AO，贪心模式）
const meshChunks = new Map();
for (let cz = 0; cz < 8; cz++) for (let cx = 0; cx < 8; cx++) meshChunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
const access = createWorldMeshAccess(meshChunks);
const atlas = getDefaultAtlas();
let sectionCount = 0;
let meshTotalMs = 0;
let surfaceCount = 0;
let surfaceTotalMs = 0;
let plainQuads = 0;
let greedyQuads = 0;
for (const [, chunk] of meshChunks) {
  let topSection = -1;
  for (let s = chunk.sections.length - 1; s >= 0; s--) {
    const section = chunk.sections[s];
    if (section && section.nonAirCount > 0) { topSection = s; break; }
  }
  for (let s = 0; s < chunk.sections.length; s++) {
    const section = chunk.sections[s];
    if (!section || section.nonAirCount === 0) continue;
    const started = performance.now();
    const greedy = meshChunkSection(chunk, s, access, { atlas, greedy: true, ao: true, smoothLighting: true });
    const elapsed = performance.now() - started;
    if (greedy.quads === 0) continue;
    sectionCount++;
    meshTotalMs += elapsed;
    if (s === topSection) { surfaceCount++; surfaceTotalMs += elapsed; }
    const plain = meshChunkSection(chunk, s, access, { atlas, greedy: false, ao: true, smoothLighting: true });
    plainQuads += plain.quads;
    greedyQuads += greedy.quads;
  }
}
const meshAvgMs = meshTotalMs / Math.max(1, sectionCount);
const surfaceMeshMs = surfaceTotalMs / Math.max(1, surfaceCount);
const mergeRatio = greedyQuads / Math.max(1, plainQuads);
const summary = {
  seed: SEED,
  sampleChunks: requested.length,
  genMs: +genMs.toFixed(4),
  lightMs: +lightMs.toFixed(4),
  meshAvgMs: +meshAvgMs.toFixed(4),
  surfaceMeshMs: +surfaceMeshMs.toFixed(4),
  mergeRatio: +mergeRatio.toFixed(4),
  greedyReductionPct: +((1 - mergeRatio) * 100).toFixed(2),
  sampleFaces: plainQuads,
  sampleQuads: greedyQuads,
  sections: sectionCount,
  surfaceSections: surfaceCount,
  renderEnv: 'node-only',
  repeat: {
    pass1Ms: +pass1.avgMs.toFixed(4),
    pass2Ms: +pass2.avgMs.toFixed(4),
    diffPct: +repeatDiffPct.toFixed(3),
  },
  deterministic: {
    hashA, hashB, hashOther,
    stable: hashA === hashB,
    seedSensitive: hashA !== hashOther,
  },
};
console.log(JSON.stringify(summary));
const perfDir = 'docs/perf';
mkdirSync(perfDir, { recursive: true });
writeFileSync(join(perfDir, 'P2-baseline.json'), JSON.stringify(summary, null, 2) + '\n');
const mdPath = join(perfDir, 'P2.md');
const section = [
  '<!-- P2-017:START -->',
  '## P2-017 / P2-033 地形生成与网格基准',
  '',
  `- 独立 Node 进程（无 --coverage），种子 ${SEED}，${requested.length} 区块两轮预热实测：genMs=${genMs.toFixed(3)} ms/区块（≤8），两轮差异 ${repeatDiffPct.toFixed(2)}%（<5%），lightMs=${lightMs.toFixed(4)} ms/区块`, 
  `- 非空 section 网格（开启 AO/smoothLighting/贪心，${sectionCount} 个 section）：meshAvgMs=${meshAvgMs.toFixed(3)} ms/section（≤4），地表 section surfaceMeshMs=${surfaceMeshMs.toFixed(3)} ms`, 
  `- 同批 section 面数：plain=${plainQuads}，greedy=${greedyQuads}，mergeRatio=${mergeRatio.toFixed(3)}（下降 ${(100 * (1 - mergeRatio)).toFixed(1)}%）`, 
  `- 确定性：同种子 hash ${hashA}（稳定 ${hashA === hashB}，异种子不同 ${hashA !== hashOther}）`, 
  '- 机读文件：docs/perf/P2-baseline.json',
  '<!-- P2-017:END -->',
].join('\n');
if (existsSync(mdPath)) {
  let existing = readFileSync(mdPath, 'utf8');
  if (existing.includes('<!-- P2-017:START -->')) existing = existing.replace(/<!-- P2-017:START -->[\s\S]*?<!-- P2-017:END -->/, section);
  else existing += (existing.endsWith('\n') ? '\n' : '\n\n') + section + '\n';
  writeFileSync(mdPath, existing);
} else writeFileSync(mdPath, '# P2 性能与视觉基线\n\n' + section + '\n');
if (genMs > 8) throw new Error(`genMs 超限: ${genMs}`);
if (meshAvgMs > 4) throw new Error(`meshAvgMs 超限: ${meshAvgMs}`);
if (repeatDiffPct >= 5) throw new Error(`重复测量差异超限: ${repeatDiffPct}`);
