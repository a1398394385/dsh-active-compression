import { mergeChunkHashes } from '../chunkHash';

export interface ChunkExecutor {
  execute(cx: number, cz: number): Promise<string>;
  close(): Promise<void> | void;
}

export interface DeliverEvent {
  cx: number;
  cz: number;
  hash: string;
  index: number;
  completedNeighbors: number;
  completedTasks: number;
}

export interface PoolRunResult {
  results: Map<string, string>;
  delivered: Array<{ cx: number; cz: number; hash: string }>;
  mergedHash: string;
  maxConcurrent: number;
  completedTasks: number;
}

export interface PoolRunOptions {
  onDeliver?: (event: DeliverEvent) => void;
}

function keyOf(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export class ChunkWorkerPool {
  constructor(
    readonly executor: ChunkExecutor,
    readonly concurrency: number,
  ) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError(`非法并发上限: ${concurrency}`);
    }
  }

  async run(request: ReadonlyArray<readonly [number, number]>, options: PoolRunOptions = {}): Promise<PoolRunResult> {
    const uniqueRequest: Array<[number, number]> = [];
    const requestSeen = new Set<string>();
    for (const [cx, cz] of request) {
      const key = keyOf(cx, cz);
      if (requestSeen.has(key)) continue;
      requestSeen.add(key);
      uniqueRequest.push([cx, cz]);
    }
    const taskKeys: Array<[number, number]> = [];
    const taskSeen = new Set<string>();
    for (const [cx, cz] of uniqueRequest) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const nz = cz + dz;
          const key = keyOf(nx, nz);
          if (taskSeen.has(key)) continue;
          taskSeen.add(key);
          taskKeys.push([nx, nz]);
        }
      }
    }
    const results = new Map<string, string>();
    const delivered: Array<{ cx: number; cz: number; hash: string }> = [];
    const completed = new Map<string, string>();
    let active = 0;
    let maxConcurrent = 0;
    let deliverIndex = 0;
    let failed = false;
    return await new Promise<PoolRunResult>((resolve, reject) => {
      const fail = (error: unknown) => {
        if (failed) return;
        failed = true;
        reject(error);
      };
      const deliverReady = () => {
        while (deliverIndex < uniqueRequest.length) {
          const [cx, cz] = uniqueRequest[deliverIndex]!;
          const key = keyOf(cx, cz);
          const hash = completed.get(key);
          if (hash === undefined) break;
          let ready = true;
          for (let dz = -1; dz <= 1 && ready; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dz === 0) continue;
              if (!completed.has(keyOf(cx + dx, cz + dz))) {
                ready = false;
                break;
              }
            }
          }
          if (!ready) break;
          results.set(key, hash);
          delivered.push({ cx, cz, hash });
          options.onDeliver?.({
            cx,
            cz,
            hash,
            index: deliverIndex,
            completedNeighbors: 8,
            completedTasks: completed.size,
          });
          deliverIndex++;
        }
      };
      const pump = () => {
        if (failed) return;
        while (active < this.concurrency && taskKeys.length > 0) {
          const [cx, cz] = taskKeys.shift()!;
          const key = keyOf(cx, cz);
          active++;
          if (active > maxConcurrent) maxConcurrent = active;
          this.executor.execute(cx, cz).then(
            (hash) => {
              if (failed) return;
              active--;
              completed.set(key, hash);
              deliverReady();
              pump();
            },
            (error) => fail(error),
          );
        }
        if (active === 0 && taskKeys.length === 0) {
          if (deliverIndex < uniqueRequest.length) {
            fail(new Error(`邻居屏障未满足：仍有 ${uniqueRequest.length - deliverIndex} 个请求区块未交付`));
            return;
          }
          resolve({
            results,
            delivered,
            mergedHash: mergeChunkHashes(delivered),
            maxConcurrent,
            completedTasks: completed.size,
          });
        }
      };
      pump();
    });
  }
}

export async function sequentialChunkHash(
  seed: number,
  request: ReadonlyArray<readonly [number, number]>,
  generate: (cx: number, cz: number) => string,
): Promise<string> {
  void seed;
  const entries: Array<{ cx: number; cz: number; hash: string }> = [];
  const seen = new Set<string>();
  for (const [cx, cz] of request) {
    const key = keyOf(cx, cz);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ cx, cz, hash: generate(cx, cz) });
  }
  return mergeChunkHashes(entries);
}
