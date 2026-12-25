import { describe, expect, it } from 'vitest';
import { GeneratorPool, WorldGenerator, mergeChunkHashes, neighborsOf, type GeneratedChunkResult, type PoolExecutor } from '@mc/world';

const FAST_OPTIONS = { structures: false, features: false, ores: false, carvers: false };

function regionChunks(cx0: number, cz0: number, width: number, height: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let dz = 0; dz < height; dz++) for (let dx = 0; dx < width; dx++) out.push([cx0 + dx, cz0 + dz]);
  return out;
}

function makeWorldExecutors(count: number): PoolExecutor[] {
  return Array.from({ length: count }, (_, index) => {
    const generator = new WorldGenerator(20261225, FAST_OPTIONS);
    return { id: index, generate: async (cx: number, cz: number) => generator.generateChunk(cx, cz).hash() };
  });
}

describe('world/pool', () => {
  it('1 个与 8 个执行器合并结果哈希一致', async () => {
    const chunks = regionChunks(0, 0, 4, 4);
    const one = await new GeneratorPool(makeWorldExecutors(1)).generate(chunks);
    const eight = await new GeneratorPool(makeWorldExecutors(8)).generate(chunks);
    expect(one.results).toHaveLength(16);
    expect(eight.results).toHaveLength(16);
    expect(eight.results).toEqual(one.results);
    expect(mergeChunkHashes(eight.results)).toBe(mergeChunkHashes(one.results));
    expect(one.stats.tasks).toBe(36);
    expect(eight.stats.tasks).toBe(36);
  }, 30000);

  it('8 个执行器合并哈希与单线程顺序生成一致', async () => {
    const chunks = regionChunks(0, 0, 4, 4);
    const generator = new WorldGenerator(20261225, FAST_OPTIONS);
    const sequential: GeneratedChunkResult[] = chunks.map(([cx, cz]) => ({ cx, cz, hash: generator.generateChunk(cx, cz).hash() }));
    const pooled = await new GeneratorPool(makeWorldExecutors(8)).generate(chunks);
    expect(mergeChunkHashes(pooled.results)).toBe(mergeChunkHashes(sequential));
    expect(pooled.results).toEqual(sequential);
  }, 30000);

  it('结果按请求顺序交付且与完成顺序无关', async () => {
    const chunks = regionChunks(0, 0, 3, 3);
    const completionOrder: string[] = [];
    const deliveredOrder: string[] = [];
    const executors: PoolExecutor[] = Array.from({ length: 4 }, (_, index) => ({
      id: index,
      generate: (cx: number, cz: number) => new Promise<string>((resolve) => {
        const delay = ((Math.abs(cx * 7 + cz * 13 + 5) % 9) + 1) * (index + 1);
        setTimeout(() => {
          completionOrder.push(`${cx},${cz}`);
          resolve(`hash-${cx}-${cz}`);
        }, delay);
      }),
    }));
    const pool = new GeneratorPool(executors, { onDeliver: (result) => deliveredOrder.push(`${result.cx},${result.cz}`) });
    const run = await pool.generate(chunks);
    const requestedOrder = chunks.map(([cx, cz]) => `${cx},${cz}`);
    expect(deliveredOrder).toEqual(requestedOrder);
    expect(run.results.map((r) => `${r.cx},${r.cz}`)).toEqual(requestedOrder);
    expect(completionOrder).not.toEqual(requestedOrder);
    expect(run.stats.completedTasks).toBe(25);
  }, 30000);

  it('邻居屏障：交付前 8 邻邻居必须已返回，且并发不超过执行器数量', async () => {
    const chunks = regionChunks(0, 0, 3, 3);
    const completed = new Set<string>();
    let active = 0; let maxActive = 0; let violations = 0; let checked = 0;
    const executors: PoolExecutor[] = Array.from({ length: 4 }, (_, index) => ({
      id: index,
      generate: (cx: number, cz: number) => new Promise<string>((resolve) => {
        active++; if (active > maxActive) maxActive = active;
        const delay = ((Math.abs(cx * 3 + cz * 5 + index) % 7) + 1) * 2;
        setTimeout(() => {
          active--;
          completed.add(`${cx},${cz}`);
          resolve(`h-${cx}-${cz}`);
        }, delay);
      }),
    }));
    const pool = new GeneratorPool(executors, {
      onDeliver: (result) => {
        checked++;
        for (const [nx, nz] of neighborsOf(result.cx, result.cz)) {
          if (!completed.has(`${nx},${nz}`)) violations++;
        }
      },
    });
    const run = await pool.generate(chunks);
    expect(run.results).toHaveLength(9);
    expect(checked).toBe(9);
    expect(violations).toBe(0);
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(run.stats.maxConcurrency).toBeLessThanOrEqual(4);
    expect(run.stats.barrierChecks).toBe(9);
  }, 30000);

  it('mergeChunkHashes 对顺序敏感且稳定', () => {
    const results: GeneratedChunkResult[] = [
      { cx: 0, cz: 0, hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
      { cx: 1, cz: 0, hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    ];
    expect(mergeChunkHashes(results)).toBe(mergeChunkHashes([...results]));
    expect(mergeChunkHashes(results)).not.toBe(mergeChunkHashes([...results].reverse()));
  });
});
