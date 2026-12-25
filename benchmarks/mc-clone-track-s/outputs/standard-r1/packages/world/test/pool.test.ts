import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ChunkGenerationPool,
  generateSequentialHashes,
  mergeChunkHashes,
  type ChunkRequest,
} from "../src/gen/pool";

const SEED = 12345;
const FAST_OPTIONS = { caves: false, canyons: false, ores: false, features: false };

function gridRequests(width: number, height: number): ChunkRequest[] {
  const requests: ChunkRequest[] = [];
  for (let cz = 0; cz < height; cz++) {
    for (let cx = 0; cx < width; cx++) requests.push({ cx, cz });
  }
  return requests;
}

describe("P2-016 并行生成 Worker 池与确定性合并", () => {
  it("async 确定性合并：1 个与 8 个执行器合并结果哈希一致", async () => {
    const requests = gridRequests(2, 2);
    const pool1 = new ChunkGenerationPool({
      seed: SEED,
      workers: 1,
      mode: "inline",
      options: FAST_OPTIONS,
    });
    const pool8 = new ChunkGenerationPool({
      seed: SEED,
      workers: 8,
      mode: "inline",
      options: FAST_OPTIONS,
    });
    const result1 = await pool1.generate(requests);
    const result8 = await pool8.generate(requests);
    expect(result1.mergedHash).toBe(result8.mergedHash);
    expect(result1.results.map((r) => r.hash)).toEqual(result8.results.map((r) => r.hash));
  });

  it("async 确定性合并与单线程顺序生成哈希一致", async () => {
    const requests = gridRequests(2, 2);
    const sequentialHashes = await generateSequentialHashes(SEED, FAST_OPTIONS, requests);
    const sequentialMerged = mergeChunkHashes(
      sequentialHashes.map((hash, i) => ({
        cx: requests[i]!.cx,
        cz: requests[i]!.cz,
        hash,
      })),
    );
    const pool = new ChunkGenerationPool({
      seed: SEED,
      workers: 4,
      mode: "inline",
      options: FAST_OPTIONS,
    });
    const result = await pool.generate(requests);
    expect(result.mergedHash).toBe(sequentialMerged);
    expect(result.results.map((r) => r.hash)).toEqual(sequentialHashes);
  });

  it("async 结果按请求顺序交付且交付前 8 邻邻居已返回", async () => {
    const requests = gridRequests(4, 4);
    const pool = new ChunkGenerationPool({
      seed: SEED,
      workers: 3,
      mode: "inline",
      options: FAST_OPTIONS,
      inlineDelay: (_request, index) => Math.max(0, (15 - index) * 2),
    });
    const result = await pool.generate(requests);
    expect(result.deliveryOrder).toEqual(requests.map((r) => ({ cx: r.cx, cz: r.cz })));
    expect(result.events).toHaveLength(requests.length);
    const requestSet = new Set(requests.map((r) => `${r.cx},${r.cz}`));
    for (const event of result.events) {
      expect(event.neighborsReady).toBe(true);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const neighborKey = `${event.cx + dx},${event.cz + dz}`;
          if (!requestSet.has(neighborKey)) continue;
          const completedAt = result.completionOrder.indexOf(neighborKey);
          expect(completedAt).toBeGreaterThanOrEqual(0);
          expect(completedAt).toBeLessThan(event.completedCount);
        }
      }
    }
    expect(result.completionOrder).not.toEqual(
      requests.map((r) => `${r.cx},${r.cz}`),
    );
  });

  it("async 并发上限不超过执行器数量", async () => {
    const requests = gridRequests(4, 4);
    for (const workers of [1, 2, 3, 5]) {
      const pool = new ChunkGenerationPool({
        seed: SEED,
        workers,
        mode: "inline",
        options: FAST_OPTIONS,
        inlineDelay: () => 1,
      });
      const result = await pool.generate(requests);
      expect(result.maxConcurrency).toBeLessThanOrEqual(workers);
      expect(result.maxConcurrency).toBeGreaterThanOrEqual(1);
      expect(result.workerCount).toBe(workers);
    }
  });

  it("async 真实 Worker 池吞吐提升 ≥1.5× 且合并哈希与单线程一致", async () => {
    const requests = gridRequests(16, 8);
    const sequentialStart = performance.now();
    const sequentialHashes = await generateSequentialHashes(SEED, {}, requests);
    const sequentialMs = performance.now() - sequentialStart;
    const sequentialMerged = mergeChunkHashes(
      sequentialHashes.map((hash, i) => ({
        cx: requests[i]!.cx,
        cz: requests[i]!.cz,
        hash,
      })),
    );
    const pool = new ChunkGenerationPool({
      seed: SEED,
      workers: 4,
      mode: "threads",
      options: {},
    });
    const result = await pool.generate(requests);
    const speedup = sequentialMs / result.elapsedMs;
    console.log(
      JSON.stringify({
        chunks: requests.length,
        workers: 4,
        sequentialMs: Number(sequentialMs.toFixed(2)),
        poolMs: Number(result.elapsedMs.toFixed(2)),
        speedup: Number(speedup.toFixed(2)),
        mergedHash: result.mergedHash,
      }),
    );
    expect(result.mergedHash).toBe(sequentialMerged);
    expect(result.results.map((r) => r.hash)).toEqual(sequentialHashes);
    expect(result.maxConcurrency).toBeLessThanOrEqual(4);
    expect(speedup).toBeGreaterThanOrEqual(1.5);
  }, 120000);

  it("性能记录 docs/perf/P2.md 存在且记录实测加速比 ≥1.5×", () => {
    const perfPath = "docs/perf/P2.md";
    expect(existsSync(perfPath)).toBe(true);
    const text = readFileSync(perfPath, "utf8");
    expect(text).toMatch(/加速比/);
    expect(text).toMatch(/mergedHash/);
    const match = text.match(/加速比[^0-9]*([0-9]+\.[0-9]+)/);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(1.5);
  });
});

