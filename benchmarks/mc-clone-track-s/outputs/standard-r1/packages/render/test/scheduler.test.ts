import { describe, expect, it } from "vitest";
import {
  MeshScheduler,
  type MeshData,
} from "@mc/render";

function emptyMesh(): MeshData {
  return {
    faces: 0,
    quads: 0,
    opaqueQuads: 0,
    cutoutQuads: 0,
    semiQuads: 0,
    vertices: 0,
    channels: {
      opaque: { quads: 0, vertices: 0, interleaved: new Float32Array(0) },
      cutout: { quads: 0, vertices: 0, interleaved: new Float32Array(0) },
      semi: { quads: 0, vertices: 0, interleaved: new Float32Array(0) },
    },
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } },
    skyMax: 0,
    skySum: 0,
    aoCounts: [0, 0, 0, 0],
    mergedQuads: 0,
    lightMismatchCount: 0,
    greedy: true,
    smoothLighting: true,
  };
}

describe("P2-024 网格调度器", () => {
  it("rebuildDirty 受 section 预算与时间预算约束", () => {
    const built: Array<[number, number, number]> = [];
    const scheduler = new MeshScheduler({
      maxSectionsPerFrame: 2,
      maxMsPerFrame: 4,
      buildSection: (cx, cz, si) => {
        built.push([cx, cz, si]);
        return null;
      },
      uploadSection: () => undefined,
    });
    scheduler.markChunkDirty(0, 0, [0, 1, 2, 3, 4]);
    const r1 = scheduler.rebuildDirty();
    expect(r1.builtSections).toBe(2);
    expect(built).toHaveLength(2);
    expect(scheduler.meshQueue).toBe(3);
    expect(r1.elapsedMs).toBeGreaterThanOrEqual(0);
    const r2 = scheduler.rebuildDirty();
    expect(r2.builtSections).toBe(2);
    const r3 = scheduler.rebuildDirty();
    expect(r3.builtSections).toBe(1);
    expect(scheduler.meshQueue).toBe(0);

    let slowBuilt = 0;
    const slowScheduler = new MeshScheduler({
      maxSectionsPerFrame: 3,
      maxMsPerFrame: 2,
      buildSection: () => {
        slowBuilt++;
        const until = performance.now() + 3;
        while (performance.now() < until) {
          // 模拟单 section 构建超过时间预算，验证处理一节后立即停止。
        }
        return null;
      },
      uploadSection: () => undefined,
    });
    slowScheduler.markChunkDirty(1, 0, [0, 1, 2]);
    const slowResult = slowScheduler.rebuildDirty();
    expect(slowBuilt).toBe(1);
    expect(slowResult.builtSections).toBe(1);
    expect(scheduler.lastMeshMs).toBeLessThanOrEqual(4);
  });

  it("meshQueue 每帧更新且静止状态单调下降至 0", () => {
    const scheduler = new MeshScheduler({
      maxSectionsPerFrame: 2,
      maxMsPerFrame: 4,
      buildSection: () => emptyMesh(),
      uploadSection: () => undefined,
    });
    scheduler.markChunkDirty(0, 0, [0, 1, 2, 3]);
    scheduler.markChunkDirty(1, 0, [0, 1, 2]);
    const queues: number[] = [scheduler.meshQueue];
    let guard = 0;
    while (scheduler.meshQueue > 0 && guard < 20) {
      const result = scheduler.rebuildDirty();
      queues.push(result.meshQueue);
      guard++;
    }
    expect(scheduler.meshQueue).toBe(0);
    expect(scheduler.pendingChunks).toBe(0);
    expect(queues[0]).toBe(7);
    for (let i = 1; i < queues.length; i++) {
      expect(queues[i]!).toBeLessThan(queues[i - 1]!);
    }
    expect(scheduler.lastMeshMs).toBeGreaterThanOrEqual(0);
    expect(scheduler.lastMeshMs).toBeLessThanOrEqual(4);
  });

  it("markChunkDirty/removeChunk/clear 无悬挂键且取消生效", () => {
    const removed: Array<[number, number]> = [];
    const uploaded: Array<number> = [];
    const scheduler = new MeshScheduler({
      maxSectionsPerFrame: 1,
      maxMsPerFrame: 4,
      buildSection: () => emptyMesh(),
      uploadSection: (_cx, _cz, si) => uploaded.push(si),
      removeChunk: (cx, cz) => removed.push([cx, cz]),
    });
    scheduler.markChunkDirty(0, 0, [0, 1, 2]);
    scheduler.markChunkDirty(0, 0, [1, 2, 3]);
    expect(scheduler.meshQueue).toBe(4);
    expect(scheduler.pendingChunks).toBe(1);
    scheduler.rebuildDirty();
    expect(uploaded).toEqual([0]);
    scheduler.removeChunk(0, 0);
    expect(scheduler.hasPendingChunk(0, 0)).toBe(false);
    expect(scheduler.meshQueue).toBe(0);
    expect(removed).toEqual([[0, 0]]);
    scheduler.removeChunk(0, 0);
    expect(removed).toEqual([
      [0, 0],
      [0, 0],
    ]);
    scheduler.markChunkDirty(1, 1, [0, 1]);
    scheduler.markChunkDirty(2, 2, [0, 1]);
    scheduler.clear();
    expect(scheduler.meshQueue).toBe(0);
    expect(scheduler.pendingChunks).toBe(0);
    expect(scheduler.hasPendingChunk(1, 1)).toBe(false);
    expect(scheduler.hasPendingChunk(2, 2)).toBe(false);
    expect(scheduler.rebuildDirty().builtSections).toBe(0);
  });

  it("2,400 tick 加速飞行模拟：队列有界、卸载及时且两次模拟一致", () => {
    const runSimulation = (): { maxQueue: number; finalQueue: number; removed: number; trace: string } => {
      let removed = 0;
      const scheduler = new MeshScheduler({
        maxSectionsPerFrame: 2,
        maxMsPerFrame: 4,
        buildSection: () => emptyMesh(),
        uploadSection: () => undefined,
        removeChunk: () => {
          removed++;
        },
      });
      const radius = 2;
      const loaded = new Set<string>();
      const windowKeys = (px: number, pz: number): Set<string> => {
        const cx = Math.floor(px / 16);
        const cz = Math.floor(pz / 16);
        const keys = new Set<string>();
        for (let dz = -radius; dz <= radius; dz++) {
          for (let dx = -radius; dx <= radius; dx++) keys.add(`${cx + dx},${cz + dz}`);
        }
        return keys;
      };
      let x = 8;
      let z = 8;
      let maxQueue = 0;
      const trace: number[] = [];
      const syncWindow = (): void => {
        const needed = windowKeys(x, z);
        for (const key of [...loaded]) {
          if (needed.has(key)) continue;
          const [cx, cz] = key.split(",").map(Number) as [number, number];
          scheduler.removeChunk(cx, cz);
          loaded.delete(key);
        }
        for (const key of needed) {
          if (loaded.has(key)) continue;
          loaded.add(key);
          const [cx, cz] = key.split(",").map(Number) as [number, number];
          scheduler.markChunkDirty(cx, cz, [20, 21]);
        }
      };
      syncWindow();
      for (let tick = 0; tick < 2400; tick++) {
        // 20Hz 等效 2 分钟；速度 12 格/秒 => 每 tick 0.6 格。
        z += 0.6;
        syncWindow();
        scheduler.rebuildDirty();
        if (scheduler.meshQueue > maxQueue) maxQueue = scheduler.meshQueue;
        trace.push(scheduler.meshQueue);
      }
      for (let i = 0; i < 100 && scheduler.meshQueue > 0; i++) scheduler.rebuildDirty();
      return { maxQueue, finalQueue: scheduler.meshQueue, removed, trace: trace.join(",") };
    };
    const a = runSimulation();
    const b = runSimulation();
    console.log(
      JSON.stringify({ maxQueue: a.maxQueue, finalQueue: a.finalQueue, removed: a.removed }),
    );
    expect(a.maxQueue).toBeLessThanOrEqual(25 * 2 + 2);
    expect(a.finalQueue).toBe(0);
    expect(a.removed).toBeGreaterThan(50);
    expect(b).toEqual(a);
  });
});
