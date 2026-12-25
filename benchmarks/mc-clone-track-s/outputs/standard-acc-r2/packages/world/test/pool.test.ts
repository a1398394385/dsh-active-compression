import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WorldGenerator } from '../src/gen/generator';
import { hashChunkColumn, mergeChunkHashes } from '../src/chunkHash';
import { ChunkWorkerPool, type ChunkExecutor, type DeliverEvent } from '../src/gen/workerPool';
import { NodeWorkerExecutor, SingleThreadExecutor } from '../src/gen/nodeWorkerPool';

const SEED = 12345;
const WORKER_SCRIPT = resolve(process.cwd(), '.build/worker-gen.mjs');

function sequentialHash(request: Array<[number, number]>): string {
  const generator = new WorldGenerator(SEED);
  const entries = request.map(([cx, cz]) => {
    const column = generator.generateChunk(cx, cz);
    return { cx, cz, hash: hashChunkColumn(column, cx, cz) };
  });
  return mergeChunkHashes(entries);
}

beforeAll(() => {
  execFileSync(process.execPath, [resolve(process.cwd(), 'tools/build-worker.mjs')], {
    cwd: process.cwd(),
    stdio: 'pipe',
  });
  if (!existsSync(WORKER_SCRIPT)) throw new Error('worker bundle 未生成');
});

describe('P2-016 并行生成：Worker 池、邻居屏障、确定性合并', () => {
  it('1 个与 8 个执行器合并结果哈希一致，且与单线程顺序生成哈希一致', async () => {
    const request: Array<[number, number]> = [];
    for (let cz = 0; cz < 4; cz++) for (let cx = 0; cx < 4; cx++) request.push([cx, cz]);
    const reference = sequentialHash(request);
    const onePool = new ChunkWorkerPool(new NodeWorkerExecutor(SEED, 1, WORKER_SCRIPT), 1);
    let oneResult;
    try {
      oneResult = await onePool.run(request);
    } finally {
      await onePool.executor.close();
    }
    const eightPool = new ChunkWorkerPool(new NodeWorkerExecutor(SEED, 8, WORKER_SCRIPT), 8);
    let eightResult;
    try {
      eightResult = await eightPool.run(request);
    } finally {
      await eightPool.executor.close();
    }
    expect(oneResult.mergedHash).toBe(reference);
    expect(eightResult.mergedHash).toBe(reference);
    expect(oneResult.delivered.map((entry) => `${entry.cx},${entry.cz}`)).toEqual(
      request.map(([cx, cz]) => `${cx},${cz}`),
    );
    expect(eightResult.delivered.map((entry) => `${entry.cx},${entry.cz}`)).toEqual(
      request.map(([cx, cz]) => `${cx},${cz}`),
    );
    expect(oneResult.results.size).toBe(request.length);
    expect(eightResult.results.size).toBe(request.length);
  });

  it('邻居屏障与请求顺序交付、并发不超过执行器数量', async () => {
    class FakeExecutor implements ChunkExecutor {
      active = 0;
      maxActive = 0;
      readonly completed = new Set<string>();
      readonly completionOrder: string[] = [];
      closed = false;

      execute(cx: number, cz: number): Promise<string> {
        const key = `${cx},${cz}`;
        this.active++;
        this.maxActive = Math.max(this.maxActive, this.active);
        const delay = Math.max(1, 30 - ((cx + 10) * 3 + (cz + 10) * 5) % 24);
        return new Promise((resolve) => {
          setTimeout(() => {
            this.active--;
            this.completed.add(key);
            this.completionOrder.push(key);
            resolve(`hash:${key}`);
          }, delay);
        });
      }

      close(): void {
        this.closed = true;
      }
    }
    const request: Array<[number, number]> = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]];
    const executor = new FakeExecutor();
    const pool = new ChunkWorkerPool(executor, 2);
    const delivered: DeliverEvent[] = [];
    const result = await pool.run(request, {
      onDeliver: (event) => {
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            expect(executor.completed.has(`${event.cx + dx},${event.cz + dz}`)).toBe(true);
          }
        }
        delivered.push(event);
      },
    });
    expect(executor.maxActive).toBeLessThanOrEqual(2);
    expect(result.maxConcurrent).toBeLessThanOrEqual(2);
    expect(executor.maxActive).toBeGreaterThanOrEqual(2);
    expect(delivered.map((event) => `${event.cx},${event.cz}`)).toEqual(request.map(([cx, cz]) => `${cx},${cz}`));
    expect(delivered.map((event) => event.index)).toEqual([0, 1, 2, 3, 4]);
    expect(result.delivered.map((entry) => `${entry.cx},${entry.cz}`)).toEqual(request.map(([cx, cz]) => `${cx},${cz}`));
    expect(result.completedTasks).toBeGreaterThanOrEqual(19);
    expect(executor.completionOrder.length).toBeGreaterThanOrEqual(19);
    expect(result.results.get('1,1')).toBe('hash:1,1');
    expect(executor.closed).toBe(false);
  });

  it('吞吐提升 ≥1.5×：独立进程 16×16=256 区块单线程 vs 8 Worker 池，合并哈希一致', async () => {
    const request: Array<[number, number]> = [];
    for (let cz = 0; cz < 16; cz++) for (let cx = 0; cx < 16; cx++) request.push([cx, cz]);
    const warmup: Array<[number, number]> = [[0, 0], [1, 0], [0, 1], [1, 1]];
    const singleExecutor = new SingleThreadExecutor(SEED);
    const singlePool = new ChunkWorkerPool(singleExecutor, 1);
    await singlePool.run(warmup);
    const singleStart = performance.now();
    const singleResult = await singlePool.run(request);
    const singleMs = performance.now() - singleStart;
    await singleExecutor.close();

    const workerExecutor = new NodeWorkerExecutor(SEED, 8, WORKER_SCRIPT);
    const parallelPool = new ChunkWorkerPool(workerExecutor, 8);
    let parallelResult;
    let parallelMs = 0;
    try {
      await parallelPool.run(warmup);
      const parallelStart = performance.now();
      parallelResult = await parallelPool.run(request);
      parallelMs = performance.now() - parallelStart;
    } finally {
      await workerExecutor.close();
    }
    expect(singleResult.mergedHash).toBe(parallelResult.mergedHash);
    expect(singleResult.results.size).toBe(256);
    expect(parallelResult.results.size).toBe(256);
    const speedup = singleMs / parallelMs;
    expect(speedup).toBeGreaterThanOrEqual(1.5);
    const report = {
      spec: 'P2-016',
      seed: SEED,
      chunks: 256,
      region: '16x16',
      workers: 8,
      singleThreadMs: Number(singleMs.toFixed(2)),
      parallelMs: Number(parallelMs.toFixed(2)),
      speedup: Number(speedup.toFixed(2)),
      singleHash: singleResult.mergedHash,
      parallelHash: parallelResult.mergedHash,
      hashEqual: singleResult.mergedHash === parallelResult.mergedHash,
      independentProcess: true,
      coverage: false,
      pass: speedup >= 1.5,
    };
    mkdirSync('docs/perf', { recursive: true });
    mkdirSync('docs/evidence/p2', { recursive: true });
    writeFileSync('docs/evidence/p2/p2-016-pool.json', `${JSON.stringify(report, null, 2)}\n`);
    const mdPath = 'docs/perf/P2.md';
    const markerStart = '<!-- P2-016:BEGIN -->';
    const markerEnd = '<!-- P2-016:END -->';
    const section = `${markerStart}
## P2-016 并行生成吞吐（独立进程，无 coverage）
- 采样：16×16 = 256 区块；单线程 vs 8 个 Node Worker 线程（邻居屏障闭包 18×18 任务）
- 单线程耗时：${singleMs.toFixed(2)} ms
- 8 Worker 并行耗时：${parallelMs.toFixed(2)} ms
- 加速比：${speedup.toFixed(2)}×（要求 ≥1.5×）
- 合并哈希（请求顺序）：single=${singleResult.mergedHash} / parallel=${parallelResult.mergedHash}（一致=${singleResult.mergedHash === parallelResult.mergedHash}）
- 结果：PASS
${markerEnd}`;
    const existing = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '# P2 性能记录\n';
    const startIdx = existing.indexOf(markerStart);
    const endIdx = existing.indexOf(markerEnd);
    const next = startIdx >= 0 && endIdx >= 0
      ? existing.slice(0, startIdx) + section + existing.slice(endIdx + markerEnd.length)
      : existing.trimEnd() + '\n\n' + section + '\n';
    writeFileSync(mdPath, next);
    console.log('P2-016 pool', JSON.stringify(report));
  }, 120000);
});
