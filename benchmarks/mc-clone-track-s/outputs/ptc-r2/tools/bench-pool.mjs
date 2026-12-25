import { Worker } from 'node:worker_threads';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { WorldGenerator } from '../packages/world/src/gen/generator.ts';
import { GeneratorPool, mergeChunkHashes } from '../packages/world/src/gen/pool.ts';

const SEED = 20261225;
const SIZE = 16;
const requested = [];
for (let cz = 0; cz < SIZE; cz++) for (let cx = 0; cx < SIZE; cx++) requested.push([cx, cz]);

const singleGenerator = new WorldGenerator(SEED);
for (let i = 0; i < 8; i++) singleGenerator.generateChunk(i % 4, Math.floor(i / 4));
const singleStart = performance.now();
const singleResults = [];
for (const [cx, cz] of requested) singleResults.push({ cx, cz, hash: singleGenerator.generateChunk(cx, cz).hash() });
const singleThreadMs = performance.now() - singleStart;
const singleHash = mergeChunkHashes(singleResults);

class WorkerExecutor {
  constructor(worker, id) {
    this.worker = worker; this.id = id; this.pending = new Map(); this.nextId = 1;
    worker.on('message', (message) => {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error)); else pending.resolve(message.hash);
    });
    worker.on('error', (error) => { for (const pending of this.pending.values()) pending.reject(error); this.pending.clear(); });
  }
  generate(cx, cz) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, cx, cz });
    });
  }
}

const cpuCount = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
const workerCount = Math.min(6, Math.max(2, cpuCount - 1));
const loaderPath = fileURLToPath(new URL('./ts-resolve-loader.mjs', import.meta.url));
const workerUrl = new URL('./gen-worker-entry.mjs', import.meta.url);
const spawnStart = performance.now();
const workers = [];
const executors = [];
for (let i = 0; i < workerCount; i++) {
  const worker = new Worker(workerUrl, { execArgv: ['--import', loaderPath], workerData: { seed: SEED } });
  workers.push(worker);
  executors.push(new WorkerExecutor(worker, i));
}
const warmStart = performance.now();
await Promise.all(executors.map((executor, index) => executor.generate(2000 + index, 2000)));
const workerWarmupMs = performance.now() - warmStart;
const poolStart = performance.now();
const pool = new GeneratorPool(executors);
const poolResult = await pool.generate(requested);
const poolMs = performance.now() - poolStart;
const poolHash = mergeChunkHashes(poolResult.results);
const sameOrder = poolResult.results.every((result, index) => result.cx === singleResults[index].cx && result.cz === singleResults[index].cz && result.hash === singleResults[index].hash);
const hashEqual = poolHash === singleHash && sameOrder;
await Promise.all(workers.map((worker) => worker.terminate()));
const totalSpawnMs = performance.now() - spawnStart - workerWarmupMs - poolMs;
const speedup = singleThreadMs / poolMs;
const summary = {
  seed: SEED, chunks: requested.length, workers: workerCount, cpuCount,
  singleThreadMs: +singleThreadMs.toFixed(2), poolMs: +poolMs.toFixed(2),
  workerSpawnMs: +totalSpawnMs.toFixed(2), workerWarmupMs: +workerWarmupMs.toFixed(2),
  speedup: +speedup.toFixed(3), hashEqual, mergeHash: poolHash, singleHash,
  poolStats: poolResult.stats,
};
console.log(JSON.stringify(summary));
if (!hashEqual) throw new Error('并行合并哈希与单线程不一致');
const perfDir = 'docs/perf';
mkdirSync(perfDir, { recursive: true });
writeFileSync(join(perfDir, 'P2-016-pool.json'), JSON.stringify(summary, null, 2) + '\n');
const mdPath = join(perfDir, 'P2.md');
const sectionLines = [
  '<!-- P2-016:START -->',
  '## P2-016 并行生成基准（Worker 池）',
  '',
  `- 种子：${SEED}，区块：${requested.length}（16×16，含邻居屏障任务 ${poolResult.stats.tasks} 个），Worker 数：${workerCount}`, 
  `- 单线程耗时：${singleThreadMs.toFixed(2)} ms；多 Worker 池耗时：${poolMs.toFixed(2)} ms；加速比：${speedup.toFixed(3)}×`, 
  `- 合并哈希：${poolHash}（与单线程一致：${hashEqual}）`, 
  '<!-- P2-016:END -->',
].join('\n');
if (existsSync(mdPath)) {
  let existing = readFileSync(mdPath, 'utf8');
  if (existing.includes('<!-- P2-016:START -->')) existing = existing.replace(/<!-- P2-016:START -->[\s\S]*?<!-- P2-016:END -->/, sectionLines);
  else existing += (existing.endsWith('\n') ? '\n' : '\n\n') + sectionLines + '\n';
  writeFileSync(mdPath, existing);
} else writeFileSync(mdPath, '# P2 性能与视觉基线\n\n' + sectionLines + '\n');
if (speedup < 1.5) throw new Error(`加速比不足: ${speedup}`);
