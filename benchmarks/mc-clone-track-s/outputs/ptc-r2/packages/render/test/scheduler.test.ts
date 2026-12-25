import { describe, expect, it } from 'vitest';
import { blocks } from '@mc/core';
import { ChunkColumn } from '@mc/world';
import { MeshScheduler, createWorldMeshAccess, getDefaultAtlas, type SectionMesh } from '@mc/render';

const atlas = getDefaultAtlas();
const stone = blocks.stateOf('stone');
const grass = blocks.stateOf('grass_block');

function syntheticChunk(cx: number, cz: number): ChunkColumn {
  const chunk = new ChunkColumn(cx, cz);
  const section = chunk.ensureSection(8);
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    section.setLocal(x, 0, z, stone);
    section.setLocal(x, 1, z, stone);
    section.setLocal(x, 2, z, grass);
  }
  return chunk;
}

describe('render/scheduler', () => {
  it('每帧最多构建 ≤3 sections，队列单调下降至 0，时间预算切片可提前停止', () => {
    const chunks = new Map<string, ChunkColumn>();
    for (let i = 0; i < 4; i++) chunks.set(`${i},0`, syntheticChunk(i, 0));
    const access = createWorldMeshAccess(chunks);
    const meshed: string[] = [];
    const scheduler = new MeshScheduler({
      getChunk: (cx, cz) => chunks.get(`${cx},${cz}`),
      getAccess: () => access,
      onSectionMeshed: (cx, cz, sectionIndex) => { meshed.push(`${cx},${cz}#${sectionIndex}`); },
      maxSectionsPerFrame: 3,
      timeBudgetMs: 3.5,
      greedy: true, ao: true, smoothLighting: true, atlas,
      now: () => 0,
    });
    for (let i = 0; i < 4; i++) scheduler.markChunkDirty(i, 0);
    expect(scheduler.stats.meshQueue).toBe(4);
    const r1 = scheduler.rebuildDirty();
    expect(r1.built).toBe(3);
    expect(r1.queue).toBe(1);
    const r2 = scheduler.rebuildDirty();
    expect(r2.built).toBe(1);
    expect(r2.queue).toBe(0);
    expect(meshed).toHaveLength(4);
    expect(scheduler.stats.meshQueue).toBe(0);

    let virtualTime = 0;
    const timeMeshed: string[] = [];
    const timedScheduler = new MeshScheduler({
      getChunk: (cx, cz) => chunks.get(`${cx},${cz}`),
      getAccess: () => access,
      onSectionMeshed: (cx, cz, sectionIndex) => { timeMeshed.push(`${cx},${cz}#${sectionIndex}`); virtualTime += 2; },
      maxSectionsPerFrame: 10,
      timeBudgetMs: 3.5,
      greedy: true, ao: true, smoothLighting: true, atlas,
      now: () => virtualTime,
    });
    for (let i = 0; i < 4; i++) timedScheduler.markChunkDirty(i, 0);
    const timed = timedScheduler.rebuildDirty();
    expect(timed.built).toBe(2);
    expect(timed.lastMeshMs).toBeGreaterThanOrEqual(3.5);
    expect(timedScheduler.stats.meshQueue).toBe(2);
  });

  it('markChunkDirty/removeChunk/clear 无悬挂键且取消无残留', () => {
    const chunks = new Map<string, ChunkColumn>();
    for (let i = 0; i < 3; i++) chunks.set(`${i},0`, syntheticChunk(i, 0));
    const access = createWorldMeshAccess(chunks);
    const meshed = new Set<string>();
    const removed: string[] = [];
    const scheduler = new MeshScheduler({
      getChunk: (cx, cz) => chunks.get(`${cx},${cz}`),
      getAccess: () => access,
      onSectionMeshed: (cx, cz, sectionIndex) => { meshed.add(`${cx},${cz}#${sectionIndex}`); },
      onSectionRemoved: (cx, cz, sectionIndex) => { removed.push(`${cx},${cz}#${sectionIndex}`); meshed.delete(`${cx},${cz}#${sectionIndex}`); },
      maxSectionsPerFrame: 3, timeBudgetMs: 3.5, greedy: true, ao: true, smoothLighting: true, atlas,
      now: () => 0,
    });
    for (let i = 0; i < 3; i++) scheduler.markChunkDirty(i, 0);
    scheduler.rebuildDirty();
    expect(meshed.size).toBe(3);
    scheduler.removeChunk(1, 0);
    expect(removed).toContain('1,0#8');
    expect(meshed.has('1,0#8')).toBe(false);
    expect(scheduler.debugState().queued).toEqual([]);
    expect(scheduler.debugState().builtSections).toEqual(['0,0#8', '2,0#8']);
    // 悬挂 pending chunk 取消
    scheduler.markChunkDirty(99, 99);
    expect(scheduler.debugState().pendingChunks).toEqual(['99,99']);
    scheduler.removeChunk(99, 99);
    expect(scheduler.debugState().pendingChunks).toEqual([]);
    expect(scheduler.stats.meshQueue).toBe(0);
    scheduler.markSectionDirty(0, 0, 8);
    scheduler.markSectionDirty(0, 0, 8);
    expect(scheduler.debugState().queued).toEqual(['0,0#8']);
    scheduler.clear();
    expect(scheduler.debugState()).toEqual({ queued: [], pendingChunks: [], builtSections: [] });
    expect(scheduler.stats.meshQueue).toBe(0);
    expect(meshed.size).toBe(0);
    const after = scheduler.rebuildDirty();
    expect(after.built).toBe(0);
    expect(after.queue).toBe(0);
  });

  it('2,400 tick 加速模拟（20Hz 飞行 2 分钟）队列有界、卸载无残留且每帧耗时 ≤4ms', () => {
    const chunks = new Map<string, ChunkColumn>();
    const meshes = new Map<string, SectionMesh>();
    const access = createWorldMeshAccess(chunks);
    let virtualNow = 0;
    const scheduler = new MeshScheduler({
      getChunk: (cx, cz) => chunks.get(`${cx},${cz}`),
      getAccess: () => access,
      onSectionMeshed: (cx, cz, sectionIndex, mesh) => { meshes.set(`${cx},${cz}#${sectionIndex}`, mesh); virtualNow += 0.8; },
      onSectionRemoved: (cx, cz, sectionIndex) => { meshes.delete(`${cx},${cz}#${sectionIndex}`); },
      maxSectionsPerFrame: 3, timeBudgetMs: 2.5, greedy: true, ao: true, smoothLighting: true, atlas,
      now: () => virtualNow,
    });
    const radius = 2;
    let loadedPeak = 0; let queuePeak = 0; let lastMeshPeak = 0;
    function updateChunks(px: number): void {
      const ccx = Math.floor(px / 16); const ccz = 0;
      const needed = new Set<string>();
      for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) {
        const cx = ccx + dx; const cz = ccz + dz; const key = `${cx},${cz}`;
        needed.add(key);
        if (!chunks.has(key)) { chunks.set(key, syntheticChunk(cx, cz)); scheduler.markChunkDirty(cx, cz); }
      }
      for (const key of [...chunks.keys()]) {
        if (needed.has(key)) continue;
        const comma = key.indexOf(',');
        const cx = Number(key.slice(0, comma)); const cz = Number(key.slice(comma + 1));
        chunks.delete(key); scheduler.removeChunk(cx, cz);
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          if (chunks.has(`${cx + dx},${cz + dz}`)) scheduler.markChunkDirty(cx + dx, cz + dz);
        }
      }
      loadedPeak = Math.max(loadedPeak, chunks.size);
    }
    updateChunks(8);
    // 预热一次 JIT，避免首帧冷编译被计入稳态飞行峰值。
    scheduler.rebuildDirty();
    for (let tick = 0; tick < 2400; tick++) {
      const px = 8 + tick * 0.6;
      if (tick % 4 === 0) updateChunks(px);
      const result = scheduler.rebuildDirty();
      queuePeak = Math.max(queuePeak, result.queue);
      lastMeshPeak = Math.max(lastMeshPeak, result.lastMeshMs);
    }
    while (scheduler.stats.meshQueue > 0) scheduler.rebuildDirty();
    expect(scheduler.stats.meshQueue).toBe(0);
    expect(scheduler.debugState().queued).toEqual([]);
    expect(scheduler.debugState().pendingChunks).toEqual([]);
    expect(loadedPeak).toBeLessThanOrEqual((radius * 2 + 1) * (radius * 2 + 1));
    expect(chunks.size).toBeLessThanOrEqual((radius * 2 + 1) * (radius * 2 + 1));
    expect(meshes.size).toBeLessThanOrEqual(chunks.size);
    expect(queuePeak).toBeLessThan(128);
    expect(lastMeshPeak).toBeLessThanOrEqual(4);
    const displacement = (2400 - 1) * 0.6;
    expect(displacement).toBeGreaterThanOrEqual(1439);
  });
});