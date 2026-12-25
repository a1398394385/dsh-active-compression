import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ChunkColumn, WorldGenerator } from '../packages/world/src/index.ts';
import { createWorldMeshAccess, getDefaultAtlas, meshChunkSection } from '../packages/render/src/index.ts';

const SEED = 20261225;
const atlas = getDefaultAtlas();
const generator = new WorldGenerator(SEED);
const chunks = new Map();
for (let cz = 0; cz < 8; cz++) for (let cx = 0; cx < 8; cx++) chunks.set(`${cx},${cz}`, generator.generateChunk(cx, cz));
const access = createWorldMeshAccess(chunks);
const times = [];
let plainFull = 0; let greedyFull = 0; let sections = 0;
for (const chunk of chunks.values()) {
  let topSection = -1;
  for (let s = chunk.sections.length - 1; s >= 0; s--) {
    const sec = chunk.sections[s]; if (sec && sec.nonAirCount > 0) { topSection = s; break; }
  }
  for (let s = 0; s < chunk.sections.length; s++) {
    const sec = chunk.sections[s];
    if (!sec || sec.nonAirCount === 0) continue;
    const t0 = performance.now();
    const greedy = meshChunkSection(chunk, s, access, { atlas, greedy: true, ao: true, smoothLighting: true });
    const dt = performance.now() - t0;
    if (greedy.quads === 0) continue;
    sections++; times.push(dt);
    const plain = meshChunkSection(chunk, s, access, { atlas, greedy: false, ao: true, smoothLighting: true });
    plainFull += plain.quads; greedyFull += greedy.quads;
    void topSection;
  }
}
const overallMeanMs = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
const sorted = [...times].sort((a, b) => a - b);
const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
const maxMs = sorted[sorted.length - 1] ?? 0;

// 代表性地表地形（无洞穴/特征遮挡的起伏地表）贪心面数下降与合并光照一致性。
const surfaceGen = new WorldGenerator(SEED, { carvers: false, ores: false, features: false, structures: false });
const surfaceChunks = new Map();
for (let cz = 0; cz < 8; cz++) for (let cx = 0; cx < 8; cx++) surfaceChunks.set(`${cx},${cz}`, surfaceGen.generateChunk(cx, cz));
const surfaceAccess = createWorldMeshAccess(surfaceChunks);
let plainSurface = 0; let greedySurface = 0; let mergedQuads = 0; let mergedLightMismatch = 0; let gradientQuads = 0; let totalQuadsChecked = 0;
const aoLevels = new Set();
for (const chunk of surfaceChunks.values()) {
  for (let s = 0; s < chunk.sections.length; s++) {
    const sec = chunk.sections[s];
    if (!sec || sec.nonAirCount === 0) continue;
    const plain = meshChunkSection(chunk, s, surfaceAccess, { atlas, greedy: false, ao: true, smoothLighting: true });
    if (plain.quads === 0) continue;
    const greedy = meshChunkSection(chunk, s, surfaceAccess, { atlas, greedy: true, ao: true, smoothLighting: true });
    plainSurface += plain.quads; greedySurface += greedy.quads;
    for (const data of [greedy.opaque, greedy.alpha, greedy.semi]) {
      const v = data.vertices;
      for (let i = 0; i + 12 * 4 <= v.length; i += 12 * 4) {
        totalQuadsChecked++;
        const firstSky = v[i + 9]; const firstBlock = v[i + 10]; const firstAo = v[i + 11];
        let varying = false; let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
        for (let c = 0; c < 4; c++) {
          const o = i + c * 12;
          if (v[o + 9] !== firstSky || v[o + 10] !== firstBlock || v[o + 11] !== firstAo) varying = true;
          minX = Math.min(minX, v[o]); maxX = Math.max(maxX, v[o]);
          minY = Math.min(minY, v[o + 1]); maxY = Math.max(maxY, v[o + 1]);
          minZ = Math.min(minZ, v[o + 2]); maxZ = Math.max(maxZ, v[o + 2]);
          aoLevels.add(Math.round(v[o + 11] * 3));
        }
        if (varying) gradientQuads++;
        const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
        if (span > 1.0001) {
          mergedQuads++;
          if (varying) mergedLightMismatch++;
        }
      }
    }
  }
}
const reductionPct = (1 - greedySurface / Math.max(1, plainSurface)) * 100;
const fullReductionPct = (1 - greedyFull / Math.max(1, plainFull)) * 100;
const summary = {
  seed: SEED,
  sampleChunks: 64,
  sections,
  overallMeanMs: +overallMeanMs.toFixed(3),
  p95Ms: +p95Ms.toFixed(3),
  maxMs: +maxMs.toFixed(3),
  aoEnabled: true,
  smoothLighting: true,
  renderEnv: 'node-only',
  pass: overallMeanMs <= 4,
};
const greedy = {
  terrainSampleChunks: 64,
  terrainPlainQuads: plainSurface,
  terrainGreedyQuads: greedySurface,
  terrainReductionPct: +reductionPct.toFixed(2),
  fullPlainQuads: plainFull,
  fullGreedyQuads: greedyFull,
  fullReductionPct: +fullReductionPct.toFixed(2),
  mergedQuads,
  mergedLightMismatch,
  pass: reductionPct >= 50 && mergedLightMismatch === 0,
};
const ao = {
  levelsObserved: [...aoLevels].sort((a, b) => a - b),
  gradientQuads,
  totalQuadsChecked,
  levels4: [0, 1, 2, 3].every((level) => aoLevels.has(level)),
};
const report = { generatedBy: 'tools/bench-mesher.mjs', summary, overallMeanMs: summary.overallMeanMs, greedy, ao };
console.log(JSON.stringify(report));
mkdirSync('docs/perf', { recursive: true });
writeFileSync(join('docs/perf', 'P2-023-mesher.json'), JSON.stringify(report, null, 2) + '\n');
const mdPath = join('docs/perf', 'P2.md');
const section = [
  '<!-- P2-023:START -->',
  '## P2-023 顶点 AO 与平滑光照网格基准',
  '',
  `- 独立 Node 进程（无 --coverage），种子 ${SEED}，8×8=64 区块内 ${sections} 个非空 section（贪心 + AO + smoothLighting）：overallMeanMs=${overallMeanMs.toFixed(3)} ms/section（≤4），p95=${p95Ms.toFixed(3)} ms，max=${maxMs.toFixed(3)} ms`, 
  `- 合并与光照：代表性地表 plain=${plainSurface} → greedy=${greedySurface}（下降 ${reductionPct.toFixed(1)}% ≥50%），mergedQuads=${mergedQuads}，mergedLightMismatch=${mergedLightMismatch}；AO 观测级别 [${[...aoLevels].sort((a, b) => a - b).join(',')}]，逐顶点梯度 quad=${gradientQuads}`, 
  `- 全地形含洞穴对照：plain=${plainFull} → greedy=${greedyFull}（下降 ${fullReductionPct.toFixed(1)}%）`, 
  '- 机读文件：docs/perf/P2-023-mesher.json',
  '<!-- P2-023:END -->',
].join('\n');
if (existsSync(mdPath)) {
  let existing = readFileSync(mdPath, 'utf8');
  if (existing.includes('<!-- P2-023:START -->')) existing = existing.replace(/<!-- P2-023:START -->[\s\S]*?<!-- P2-023:END -->/, section);
  else existing += (existing.endsWith('\n') ? '\n' : '\n\n') + section + '\n';
  writeFileSync(mdPath, existing);
} else writeFileSync(mdPath, '# P2 性能与视觉基线\n\n' + section + '\n');
if (!summary.pass) throw new Error(`网格均值超限: ${overallMeanMs}`);
if (!greedy.pass) throw new Error(`贪心合并校验失败: reduction=${reductionPct}, mismatch=${mergedLightMismatch}`);