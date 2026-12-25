import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { defaultState, SECTION_VOLUME } from '@mc/core';
import { Section, World } from '@mc/world';
import { meshSection, type MeshData, type SectionMesh } from '../src/mesher';

function makeCornerSection(): Section {
  const stone = defaultState('stone');
  const section = new Section(0);
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      section.setLocal(x, 0, z, stone);
      for (let y = 1; y < 16; y++) section.setSkyLight(x, y, z, 15);
    }
  }
  for (let y = 1; y <= 4; y++) {
    for (let z = 0; z < 8; z++) section.setLocal(0, y, z, stone);
  }
  for (let y = 1; y <= 4; y++) {
    for (let x = 0; x < 8; x++) section.setLocal(x, y, 0, stone);
  }
  return section;
}

function cornerNeighborState(stone: number): (lx: number, ly: number, lz: number) => number {
  return (lx, ly, lz) => {
    const outsideXZ = lx < 0 || lx >= 16 || lz < 0 || lz >= 16;
    if (ly < 0) return stone;
    if (outsideXZ && ly === 0) return stone;
    return 0;
  };
}

function meshEquals(a: MeshData, b: MeshData): boolean {
  const arrays: Array<[ArrayLike<number>, ArrayLike<number>]> = [
    [a.positions, b.positions],
    [a.normals, b.normals],
    [a.tileUvs, b.tileUvs],
    [a.tileRects, b.tileRects],
    [a.lights, b.lights],
    [a.ao, b.ao],
    [a.indices, b.indices],
  ];
  for (const [left, right] of arrays) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      if (left[i] !== right[i]) return false;
    }
  }
  return a.quads === b.quads && a.vertices === b.vertices;
}

describe('P2-023 顶点 AO 与平滑光照', () => {
  it('AO 4 级编码：凹角/内拐角出现 0 级暗边且真实地形存在逐顶点光照梯度', () => {
    const stone = defaultState('stone');
    const section = makeCornerSection();
    const mesh = meshSection(section, {
      smoothLighting: true,
      greedy: true,
      getNeighborState: cornerNeighborState(stone),
    });
    const counts = new Map<number, number>();
    for (const level of mesh.channels.opaque.ao) counts.set(level, (counts.get(level) ?? 0) + 1);
    expect(counts.get(0) ?? 0).toBeGreaterThan(0);
    expect(counts.get(1) ?? 0).toBeGreaterThan(0);
    expect(counts.get(2) ?? 0).toBeGreaterThan(0);
    expect(counts.get(3) ?? 0).toBeGreaterThan(0);
    expect([...counts.keys()].sort()).toEqual([0, 1, 2, 3]);
    expect(mesh.channels.opaque.ao.length).toBe(mesh.channels.opaque.vertices);
    expect(mesh.channels.opaque.ao.length).toBe(mesh.channels.opaque.quads * 4);

    const world = new World(12345);
    for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) world.gen(cx, cz);
    const column = world.getChunk(0, 0)!;
    const topSection = column.sections[7]!;
    const terrainMesh = meshSection(topSection, {
      smoothLighting: true,
      greedy: true,
      getNeighborState: (lx, ly, lz) => world.getBlockState(lx, 48 + ly, lz),
      getNeighborSkyLight: (lx, ly, lz) => {
        const c = world.getChunk(Math.floor(lx / 16), Math.floor(lz / 16));
        if (!c) return 0;
        return c.getSkyLight(((lx % 16) + 16) % 16, 48 + ly, ((lz % 16) + 16) % 16);
      },
      getNeighborBlockLight: () => 0,
    });
    const aoLevels = new Set<number>();
    for (const level of terrainMesh.channels.opaque.ao) aoLevels.add(level);
    const skyValues = new Set<number>();
    for (let i = 0; i < terrainMesh.channels.opaque.lights.length; i += 2) {
      skyValues.add(terrainMesh.channels.opaque.lights[i]!);
    }
    expect(aoLevels.size).toBeGreaterThanOrEqual(2);
    expect(skyValues.size).toBeGreaterThanOrEqual(2);
    console.log('P2-023 terrain AO', JSON.stringify({ aoLevels: [...aoLevels].sort(), skyValueCount: skyValues.size }));
  });

  it('合并 quad 光照不被破坏（不一致数=0），smoothLighting=false 回退按面统一光照', () => {
    const stone = defaultState('stone');
    const section = new Section(0);
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        section.setLocal(x, 0, z, stone);
        section.setSkyLight(x, 1, z, x < 8 ? 15 : 8);
      }
    }
    const neighbor = cornerNeighborState(stone);
    const greedyMesh = meshSection(section, { smoothLighting: true, greedy: true, getNeighborState: neighbor });
    const plainMesh = meshSection(section, { smoothLighting: true, greedy: false, getNeighborState: neighbor });
    const signatureOf = (data: MeshData, q: number): string => {
      const base = q * 4;
      const parts: string[] = [];
      for (let v = 0; v < 4; v++) {
        parts.push(`${data.lights[(base + v) * 2]},${data.lights[(base + v) * 2 + 1]},${data.ao[base + v]}`);
      }
      return parts.join('|');
    };
    const plainSignatures = new Set<string>();
    for (const channel of ['opaque', 'cutout', 'semi'] as const) {
      const data = plainMesh.channels[channel];
      for (let q = 0; q < data.quads; q++) plainSignatures.add(signatureOf(data, q));
    }
    let lightMismatch = 0;
    for (const channel of ['opaque', 'cutout', 'semi'] as const) {
      const data = greedyMesh.channels[channel];
      for (let q = 0; q < data.quads; q++) {
        if (!plainSignatures.has(signatureOf(data, q))) lightMismatch++;
      }
    }
    const smoothFallback = meshSection(section, {
      smoothLighting: false,
      greedy: true,
      getNeighborState: neighbor,
    });
    let uniformMismatch = 0;
    let nonMaxAo = 0;
    for (const channel of ['opaque', 'cutout', 'semi'] as const) {
      const data = smoothFallback.channels[channel];
      for (let q = 0; q < data.quads; q++) {
        const base = q * 4;
        const sky0 = data.lights[base * 2]!;
        const block0 = data.lights[base * 2 + 1]!;
        for (let v = 0; v < 4; v++) {
          if (data.lights[(base + v) * 2] !== sky0 || data.lights[(base + v) * 2 + 1] !== block0) uniformMismatch++;
          if (data.ao[base + v] !== 3) nonMaxAo++;
        }
      }
    }
    expect(uniformMismatch).toBe(0);
    expect(nonMaxAo).toBe(0);
    const smoothQuads = greedyMesh.channels.opaque.quads;
    const flatQuads = smoothFallback.channels.opaque.quads;
    expect(smoothQuads).toBeGreaterThan(1);
    expect(flatQuads).toBe(2);
    expect(lightMismatch).toBe(0);
    console.log('P2-023 merge light', JSON.stringify({ lightMismatch, uniformMismatch, nonMaxAo, smoothQuads, flatQuads }));
  });

  it('同场景两次网格构建逐字节一致；均值 ≤4ms 且 greedy.pass=true（落盘 P2-023-mesher.json）', () => {
    const world = new World(12345);
    for (let cz = 0; cz < 8; cz++) {
      for (let cx = 0; cx < 8; cx++) world.gen(cx, cz);
    }
    const optionsFor = (cx: number, cz: number, si: number) => ({
      smoothLighting: true,
      greedy: true,
      getNeighborState: (lx: number, ly: number, lz: number) => {
        const wx = cx * 16 + lx;
        const wy = -64 + si * 16 + ly;
        const wz = cz * 16 + lz;
        return world.getBlockState(wx, wy, wz);
      },
      getNeighborSkyLight: (lx: number, ly: number, lz: number) => {
        const wx = cx * 16 + lx;
        const wy = -64 + si * 16 + ly;
        const wz = cz * 16 + lz;
        const c = world.getChunk(Math.floor(wx / 16), Math.floor(wz / 16));
        if (!c) return 0;
        return c.getSkyLight(((wx % 16) + 16) % 16, wy, ((wz % 16) + 16) % 16);
      },
      getNeighborBlockLight: () => 0,
    });
    // 预热
    for (let i = 0; i < 8; i++) {
      const col = world.getChunk(i, 0)!;
      const sec = col.sections[7];
      if (sec) meshSection(sec, optionsFor(i, 0, 7));
    }
    let sectionsMeshed = 0;
    let totalMs = 0;
    let deterministic = true;
    const sampleForDeterminism: Array<{ mesh: SectionMesh; section: Section; cx: number; cz: number; si: number }> = [];
    for (let cz = 0; cz < 8; cz++) {
      for (let cx = 0; cx < 8; cx++) {
        const col = world.getChunk(cx, cz)!;
        for (let si = 0; si < 24; si++) {
          const sec = col.sections[si];
          if (!sec || sec.nonAirCount === 0) continue;
          const t0 = performance.now();
          const mesh = meshSection(sec, optionsFor(cx, cz, si));
          totalMs += performance.now() - t0;
          sectionsMeshed++;
          if (sampleForDeterminism.length < 24 && si === 7) {
            sampleForDeterminism.push({ mesh, section: sec, cx, cz, si });
          }
        }
      }
    }
    for (const sample of sampleForDeterminism) {
      const again = meshSection(sample.section, optionsFor(sample.cx, sample.cz, sample.si));
      for (const channel of ['opaque', 'cutout', 'semi'] as const) {
        if (!meshEquals(sample.mesh.channels[channel], again.channels[channel])) deterministic = false;
      }
    }
    const overallMeanMs = totalMs / Math.max(1, sectionsMeshed);
    const col0 = world.getChunk(0, 0)!;
    const sec0 = col0.sections[0]!;
    const plain = meshSection(sec0, { ...optionsFor(0, 0, 0), greedy: false });
    const greedy = meshSection(sec0, optionsFor(0, 0, 0));
    const reductionPct = (1 - greedy.quads / plain.quads) * 100;
    const greedyPass = greedy.quads < plain.quads && reductionPct >= 50;
    const summaryPass = overallMeanMs <= 4 && deterministic && greedyPass;
    const report = {
      spec: 'P2-023',
      renderEnv: 'node-headless-single-worker',
      measuredAt: new Date().toISOString(),
      seed: 12345,
      sampleChunks: 64,
      sampleSections: sectionsMeshed,
      summary: {
        overallMeanMs: Number(overallMeanMs.toFixed(4)),
        sectionsMeshed,
        deterministic,
        pass: summaryPass,
      },
      greedy: {
        pass: greedyPass,
        plainQuads: plain.quads,
        greedyQuads: greedy.quads,
        reductionPct: Number(reductionPct.toFixed(2)),
      },
      ao: { levels: [0, 1, 2, 3], smoothLightingFallback: true },
      pass: summaryPass,
    };
    writeFileSync('docs/perf/P2-023-mesher.json', `${JSON.stringify(report, null, 2)}\n`);
    console.log('P2-023 mesher benchmark', JSON.stringify(report.summary), JSON.stringify(report.greedy));
    expect(sectionsMeshed).toBeGreaterThan(300);
    expect(deterministic).toBe(true);
    expect(overallMeanMs).toBeLessThanOrEqual(4);
    expect(greedyPass).toBe(true);
    expect(summaryPass).toBe(true);
  }, 120000);
});
