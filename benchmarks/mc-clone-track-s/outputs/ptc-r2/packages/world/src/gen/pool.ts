// 生成器并行池：确定性合并、请求顺序交付、8 邻邻居屏障与并发上限控制。

import { StateHasher } from '@mc/math';

export interface PoolExecutor {
  id: string | number;
  generate(cx: number, cz: number): Promise<string>;
}

export interface GeneratedChunkResult {
  cx: number;
  cz: number;
  hash: string;
}

export interface PoolStats {
  tasks: number;
  requested: number;
  completedTasks: number;
  maxConcurrency: number;
  barrierChecks: number;
}

export interface PoolRunResult {
  results: GeneratedChunkResult[];
  stats: PoolStats;
}

export interface GeneratorPoolOptions {
  neighborBarrier?: boolean;
  onDeliver?: (result: GeneratedChunkResult, index: number) => void;
}

export function chunkKey(cx: number, cz: number): string { return `${cx},${cz}`; }

export function neighborsOf(cx: number, cz: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      out.push([cx + dx, cz + dz]);
    }
  }
  return out;
}

export function mergeChunkHashes(results: readonly GeneratedChunkResult[]): string {
  const hasher = new StateHasher();
  for (const result of results) {
    hasher.updateInt32(result.cx);
    hasher.updateInt32(result.cz);
    hasher.updateString(result.hash);
  }
  return hasher.digest();
}

export class GeneratorPool {
  private readonly executors: PoolExecutor[];
  private readonly options: GeneratorPoolOptions;

  constructor(executors: PoolExecutor[], options: GeneratorPoolOptions = {}) {
    if (executors.length === 0) throw new Error('生成器池至少需要 1 个执行器');
    this.executors = executors;
    this.options = options;
  }

  async generate(chunks: readonly (readonly [number, number])[]): Promise<PoolRunResult> {
    if (chunks.length === 0) {
      return { results: [], stats: { tasks: 0, requested: 0, completedTasks: 0, maxConcurrency: 0, barrierChecks: 0 } };
    }
    const requested = chunks.map(([cx, cz]) => [cx, cz] as [number, number]);
    const barrier = this.options.neighborBarrier ?? true;
    const taskMap = new Map<string, [number, number]>();
    const addTask = (cx: number, cz: number): void => { const key = chunkKey(cx, cz); if (!taskMap.has(key)) taskMap.set(key, [cx, cz]); };
    for (const [cx, cz] of requested) {
      addTask(cx, cz);
      if (barrier) for (const [nx, nz] of neighborsOf(cx, cz)) addTask(nx, nz);
    }
    const tasks = [...taskMap.values()];
    const completed = new Map<string, string>();
    const busy = new Array<boolean>(this.executors.length).fill(false);
    const results: GeneratedChunkResult[] = [];
    let nextTask = 0;
    let active = 0;
    let maxConcurrency = 0;
    let completedTasks = 0;
    let delivered = 0;
    let barrierChecks = 0;
    let failed = false;
    await new Promise<void>((resolve, reject) => {
      const finish = (): void => { if (delivered === requested.length && active === 0) resolve(); };
      const tryDeliver = (): void => {
        while (delivered < requested.length) {
          const [rx, rz] = requested[delivered]!;
          const key = chunkKey(rx, rz);
          const hash = completed.get(key);
          if (hash === undefined) break;
          if (barrier) {
            let ready = true;
            for (const [nx, nz] of neighborsOf(rx, rz)) {
              if (!completed.has(chunkKey(nx, nz))) { ready = false; break; }
            }
            if (!ready) break;
            barrierChecks++;
          }
          const result: GeneratedChunkResult = { cx: rx, cz: rz, hash };
          results.push(result);
          this.options.onDeliver?.(result, delivered);
          delivered++;
        }
        finish();
      };
      const pump = (): void => {
        if (failed) return;
        while (active < this.executors.length && nextTask < tasks.length) {
          const slot = busy.indexOf(false);
          if (slot < 0) break;
          const executor = this.executors[slot]!;
          const [cx, cz] = tasks[nextTask++]!;
          busy[slot] = true;
          active++;
          if (active > maxConcurrency) maxConcurrency = active;
          Promise.resolve()
            .then(() => executor.generate(cx, cz))
            .then((hash) => {
              completed.set(chunkKey(cx, cz), hash);
              completedTasks++;
              busy[slot] = false;
              active--;
              tryDeliver();
              pump();
            })
            .catch((error) => {
              failed = true;
              reject(error);
            });
        }
        if (tasks.length === 0) finish();
      };
      pump();
    });
    return {
      results,
      stats: { tasks: tasks.length, requested: requested.length, completedTasks, maxConcurrency, barrierChecks },
    };
  }
}
