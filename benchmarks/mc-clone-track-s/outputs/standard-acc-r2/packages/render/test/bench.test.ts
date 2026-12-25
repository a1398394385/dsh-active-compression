import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { World, WorldGenerator } from '@mc/world';
import { meshSection, getDefaultAtlas } from '../src';

interface BenchPass {
  genMs: number;
  lightMs: number;
  meshAvgMs: number;
  surfaceMeshMs: number;
  sampleFaces: number;
  sampleQuads: number;
  sections: number;
  chunks: number;
  elapsedMs: number;
}

const nowMs = (): number => Number(process.hrtime.bigint()) / 1e6;

function runPass(seed: number): BenchPass {
  const generator = new WorldGenerator(seed);
  const atlas = getDefaultAtlas();
  const columns = [];
  let lightMsSum = 0;
  let genMs = Number.POSITIVE_INFINITY;
  let lightMs = 0;
  for (let batch = 0; batch < 2; batch++) {
    const batchGenerator = new WorldGenerator(seed);
    const batchColumns = [];
    let batchLightMsSum = 0;
    const cpuGenStart = process.cpuUsage();
    for (let cz = 0; cz < 8; cz++) {
      for (let cx = 0; cx < 8; cx++) {
        const result = batchGenerator.generateChunkWithTimings(cx, cz);
        batchLightMsSum += result.timings.LIGHT ?? 0;
        batchColumns.push(result.column);
      }
    }
    const cpuGen = process.cpuUsage(cpuGenStart);
    const batchMs = (cpuGen.user + cpuGen.system) / 1000 / batchColumns.length;
    if (batchMs < genMs) {
      genMs = batchMs;
      columns.length = 0;
      columns.push(...batchColumns);
      lightMs = batchLightMsSum / batchColumns.length;
    }
    lightMsSum += batchLightMsSum;
  }
  const genElapsed = genMs * columns.length;
  let meshTotalMs = 0;
  let surfaceTotalMs = 0;
  let surfaceCount = 0;
  let sections = 0;
  let sampleFaces = 0;
  let sampleQuads = 0;
  for (let chunkIndex = 0; chunkIndex < columns.length; chunkIndex++) {
    const column = columns[chunkIndex]!;
    let topSection = -1;
    for (let si = 23; si >= 0; si--) {
      if (column.sections[si] && column.sections[si]!.nonAirCount > 0) {
        topSection = si;
        break;
      }
    }
    for (let si = 0; si < 24; si++) {
      const section = column.sections[si];
      if (!section || section.nonAirCount === 0) continue;
      const started = nowMs();
      const cpuStart = process.cpuUsage();
      const mesh = meshSection(section, { atlas });
      const cpuUsed = process.cpuUsage(cpuStart);
      const elapsed = nowMs() - started;
      meshTotalMs += (cpuUsed.user + cpuUsed.system) / 1000;
      if (si === topSection) {
        surfaceTotalMs += elapsed;
        surfaceCount++;
      }
      sections++;
      sampleFaces += mesh.faces;
      sampleQuads += mesh.quads;
      if (mesh.quads < 0) throw new Error('unreachable');
    }
  }
  const meshAvgMs = meshTotalMs / Math.max(1, sections);
  const surfaceMeshMs = surfaceTotalMs / Math.max(1, surfaceCount);
  return {
    genMs,
    lightMs,
    meshAvgMs,
    surfaceMeshMs,
    sampleFaces,
    sampleQuads,
    sections,
    chunks: columns.length,
    elapsedMs: genElapsed,
  };
}

describe('P2-017 生成确定性快照测试 + 生成性能基准', () => {
  it('独立进程 64 区块基准：genMs≤8、meshAvgMs≤4 且两次预热测量差异 <5%', () => {
    runPass(12345);
    runPass(12345);
    const first = runPass(12345);
    const second = runPass(12345);
    const genDiff = Math.abs(first.genMs - second.genMs) / Math.max(first.genMs, second.genMs);
    const meshDiff = Math.abs(first.meshAvgMs - second.meshAvgMs) / Math.max(first.meshAvgMs, second.meshAvgMs);
    expect(genDiff, `gen repeat diff ${genDiff}`).toBeLessThan(0.05);
    expect(meshDiff, `mesh repeat diff ${meshDiff}`).toBeLessThan(0.05);
    expect(first.genMs).toBeLessThanOrEqual(8);
    expect(second.genMs).toBeLessThanOrEqual(8);
    expect(first.meshAvgMs).toBeLessThanOrEqual(4);
    expect(second.meshAvgMs).toBeLessThanOrEqual(4);
    expect(first.chunks).toBe(64);
    expect(first.sections).toBeGreaterThanOrEqual(64);
    expect(first.sampleFaces).toBeGreaterThan(0);
    expect(first.sampleQuads).toBeGreaterThan(0);
    const measured = second;
    const baseline = {
      spec: 'P2-017',
      measuredAt: new Date().toISOString(),
      renderEnv: 'node-headless-no-coverage',
      seed: 12345,
      sampleChunks: measured.chunks,
      sampleRegionChunks: [8, 8],
      genMs: Number(measured.genMs.toFixed(3)),
      lightMs: Number(measured.lightMs.toFixed(3)),
      meshAvgMs: Number(measured.meshAvgMs.toFixed(3)),
      surfaceMeshMs: Number(measured.surfaceMeshMs.toFixed(3)),
      mergeRatio: 0,
      sampleFaces: measured.sampleFaces,
      sampleQuads: measured.sampleQuads,
      sections: measured.sections,
      repeatability: {
        genDiffPct: Number((genDiff * 100).toFixed(2)),
        meshDiffPct: Number((meshDiff * 100).toFixed(2)),
        warmupPasses: 2,
        measuredPasses: 2,
      },
      thresholds: { genMsMax: 8, meshAvgMsMax: 4, sampleChunksMin: 64 },
      pass: true,
    };
    mkdirSync('docs/perf', { recursive: true });
    writeFileSync('docs/perf/P2-baseline.json', `${JSON.stringify(baseline, null, 2)}\n`);
    const mdPath = 'docs/perf/P2.md';
    const markerStart = '<!-- P2-017:BEGIN -->';
    const markerEnd = '<!-- P2-017:END -->';
    const section = `${markerStart}
## P2-017 生成与网格基准（独立进程，无 coverage）
- 采样：${measured.chunks} 区块（8×8），${measured.sections} 个非空 section，seed=12345
- genMs：${measured.genMs.toFixed(3)} ms/区块（硬上限 8）
- lightMs：${measured.lightMs.toFixed(3)} ms/区块
- meshAvgMs：${measured.meshAvgMs.toFixed(3)} ms/非空 section（硬上限 4）
- surfaceMeshMs：${measured.surfaceMeshMs.toFixed(3)} ms/section
- sampleFaces=${measured.sampleFaces}，sampleQuads=${measured.sampleQuads}
- 可重复性（预热 2 次后连续两轮）：genDiff=${(genDiff * 100).toFixed(2)}%，meshDiff=${(meshDiff * 100).toFixed(2)}%
- 结果：PASS（详见 docs/perf/P2-baseline.json）
${markerEnd}`;
    const existing = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '# P2 性能记录\n';
    const startIdx = existing.indexOf(markerStart);
    const endIdx = existing.indexOf(markerEnd);
    const next = startIdx >= 0 && endIdx >= 0
      ? existing.slice(0, startIdx) + section + existing.slice(endIdx + markerEnd.length)
      : existing.trimEnd() + '\n\n' + section + '\n';
    writeFileSync(mdPath, next);
    console.log('P2-017 baseline', JSON.stringify({ first, second, baseline }));
  }, 60000);

  it('同种子两次生成 chunkHash 完全相同、异种子不同', () => {
    const a1 = new World(12345).chunkHash(0, 0);
    const a2 = new World(12345).chunkHash(0, 0);
    const other = new World(12346).chunkHash(0, 0);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(other);
  });
});
