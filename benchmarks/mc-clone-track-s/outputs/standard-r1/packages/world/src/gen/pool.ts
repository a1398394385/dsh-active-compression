import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { StateHasher } from "@mc/math";
import { WorldGenerator, type WorldGeneratorOptions } from "./generator";

export interface ChunkRequest {
  cx: number;
  cz: number;
}

export interface ChunkResult {
  cx: number;
  cz: number;
  index: number;
  hash: string;
  durationMs: number;
}

export interface DeliveryEvent {
  index: number;
  cx: number;
  cz: number;
  hash: string;
  neighborsReady: boolean;
  completedCount: number;
}

export interface PoolRunResult {
  results: ChunkResult[];
  mergedHash: string;
  deliveryOrder: Array<{ cx: number; cz: number }>;
  completionOrder: string[];
  events: DeliveryEvent[];
  maxConcurrency: number;
  workerCount: number;
  elapsedMs: number;
}

export type PoolMode = "inline" | "threads";

export interface ChunkPoolConfig {
  seed: number;
  options?: WorldGeneratorOptions;
  workers: number;
  mode?: PoolMode;
  inlineDelay?: (request: ChunkRequest, index: number) => number;
}

interface PoolJob {
  id: number;
  index: number;
  request: ChunkRequest;
  resolve: (hash: string) => void;
  reject: (error: Error) => void;
}

interface PoolExecutor {
  execute(index: number, request: ChunkRequest): Promise<string>;
  close(): Promise<void>;
}

function coordKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function mergeChunkHashes(
  results: ReadonlyArray<{ cx: number; cz: number; hash: string }>,
): string {
  const hasher = new StateHasher();
  hasher.updateUint32(results.length);
  for (const result of results) {
    hasher.updateUint32(result.cx);
    hasher.updateUint32(result.cz);
    hasher.updateString(result.hash);
  }
  return hasher.digest();
}

export async function generateSequentialHashes(
  seed: number,
  options: WorldGeneratorOptions | undefined,
  requests: readonly ChunkRequest[],
): Promise<string[]> {
  const generator = new WorldGenerator(seed, options ?? {});
  return requests.map((request) => generator.chunkHash(request.cx, request.cz));
}

class InlineExecutor implements PoolExecutor {
  private readonly config: ChunkPoolConfig;
  private readonly generators: Array<WorldGenerator | undefined>;
  private nextWorker = 0;

  constructor(config: ChunkPoolConfig) {
    this.config = config;
    this.generators = new Array(config.workers);
  }

  async execute(index: number, request: ChunkRequest): Promise<string> {
    const slot = this.nextWorker++ % this.config.workers;
    const delay = this.config.inlineDelay?.(request, index) ?? 0;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    let generator = this.generators[slot];
    if (!generator) {
      generator = new WorldGenerator(this.config.seed, this.config.options ?? {});
      this.generators[slot] = generator;
    }
    return generator.chunkHash(request.cx, request.cz);
  }

  async close(): Promise<void> {
    return;
  }
}

interface WorkerSlot {
  worker: Worker;
  current: PoolJob | null;
}

class ThreadExecutor implements PoolExecutor {
  private readonly config: ChunkPoolConfig;
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PoolJob[] = [];
  private nextId = 1;
  private closed = false;

  constructor(config: ChunkPoolConfig) {
    this.config = config;
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const workerPath = path.resolve(moduleDir, "pool-worker.ts");
    const registerPath = path.resolve(moduleDir, "../../../../tools/ts-register.mjs");
    for (let i = 0; i < config.workers; i++) {
      const worker = new Worker(workerPath, {
        execArgv: ["--import", registerPath],
        workerData: { seed: config.seed, options: config.options },
      });
      const slot: WorkerSlot = { worker, current: null };
      worker.on("message", (message: { id: number; hash?: string; error?: string }) => {
        const job = slot.current;
        if (!job || job.id !== message.id) return;
        slot.current = null;
        if (message.error !== undefined) {
          job.reject(new Error(message.error));
        } else {
          job.resolve(message.hash!);
        }
        this.pump();
      });
      worker.on("error", (error: Error) => {
        this.failAll(error);
      });
      worker.on("exit", (code) => {
        if (!this.closed && code !== 0) {
          this.failAll(new Error(`生成 Worker 异常退出: code=${code}`));
        }
      });
      this.slots.push(slot);
    }
  }

  private failAll(error: Error): void {
    for (const slot of this.slots) {
      if (slot.current) {
        const job = slot.current;
        slot.current = null;
        job.reject(error);
      }
    }
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(error);
    }
  }

  execute(index: number, request: ChunkRequest): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const job: PoolJob = { id: this.nextId++, index, request, resolve, reject };
      this.queue.push(job);
      this.pump();
    });
  }

  private pump(): void {
    for (const slot of this.slots) {
      if (slot.current) continue;
      const job = this.queue.shift();
      if (!job) return;
      slot.current = job;
      slot.worker.postMessage({ id: job.id, cx: job.request.cx, cz: job.request.cz });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.slots.map((slot) => slot.worker.terminate()));
  }
}

export class ChunkGenerationPool {
  private readonly config: ChunkPoolConfig;

  constructor(config: ChunkPoolConfig) {
    this.config = config;
    if (!Number.isInteger(config.workers) || config.workers < 1) {
      throw new RangeError(`workers 必须为正整数: ${config.workers}`);
    }
  }

  private createExecutor(): PoolExecutor {
    return (this.config.mode ?? "threads") === "inline"
      ? new InlineExecutor(this.config)
      : new ThreadExecutor(this.config);
  }

  async generate(requests: readonly ChunkRequest[]): Promise<PoolRunResult> {
    const startedAt = performance.now();
    const total = requests.length;
    const workerCount = this.config.workers;
    const executor = this.createExecutor();
    const coordToIndex = new Map<string, number>();
    for (let i = 0; i < total; i++) {
      const request = requests[i]!;
      coordToIndex.set(coordKey(request.cx, request.cz), i);
    }
    const ready = new Map<number, ChunkResult>();
    const completedSet = new Set<number>();
    const results: ChunkResult[] = new Array(total);
    const events: DeliveryEvent[] = [];
    const completionOrder: string[] = [];
    let nextDeliver = 0;
    let nextJob = 0;
    let active = 0;
    let maxConcurrency = 0;
    let completedJobs = 0;
    let settled = false;

    return new Promise<PoolRunResult>((resolve, reject) => {
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        executor.close().finally(() => reject(error));
      };
      const neighborsReady = (index: number): boolean => {
        const request = requests[index]!;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const neighborIndex = coordToIndex.get(coordKey(request.cx + dx, request.cz + dz));
            if (neighborIndex !== undefined && !completedSet.has(neighborIndex)) return false;
          }
        }
        return true;
      };
      const deliver = (): void => {
        while (nextDeliver < total) {
          const result = ready.get(nextDeliver);
          if (!result) break;
          if (!neighborsReady(nextDeliver)) break;
          ready.delete(nextDeliver);
          results[nextDeliver] = result;
          const event: DeliveryEvent = {
            index: nextDeliver,
            cx: result.cx,
            cz: result.cz,
            hash: result.hash,
            neighborsReady: true,
            completedCount: completionOrder.length,
          };
          events.push(event);
          nextDeliver++;
          if (nextDeliver === total && completedJobs === total) {
            if (settled) return;
            settled = true;
            intentFinish();
          }
        }
      };
      const intentFinish = (): void => {
        const elapsedMs = Math.max(0, performance.now() - startedAt);
        const deliveryOrder = results.map((result) => ({ cx: result.cx, cz: result.cz }));
        executor
          .close()
          .then(() => {
            resolve({
              results,
              mergedHash: mergeChunkHashes(results),
              deliveryOrder,
              completionOrder,
              events,
              maxConcurrency,
              workerCount,
              elapsedMs,
            });
          })
          .catch(fail);
      };
      const launch = (): void => {
        while (active < workerCount && nextJob < total) {
          const jobIndex = nextJob++;
          const request = requests[jobIndex]!;
          active++;
          if (active > maxConcurrency) maxConcurrency = active;
          const jobStart = performance.now();
          executor.execute(jobIndex, request).then(
            (hash) => {
              active--;
              completedJobs++;
              completedSet.add(jobIndex);
              completionOrder.push(coordKey(request.cx, request.cz));
              const result: ChunkResult = {
                cx: request.cx,
                cz: request.cz,
                index: jobIndex,
                hash,
                durationMs: Math.max(0, performance.now() - jobStart),
              };
              ready.set(jobIndex, result);
              deliver();
              launch();
              if (nextDeliver === total && completedJobs === total) {
                if (settled) return;
                settled = true;
                intentFinish();
              }
            },
            (error: Error) => fail(error),
          );
        }
      };
      if (total === 0) {
        settled = true;
        executor
          .close()
          .then(() => {
            resolve({
              results: [],
              mergedHash: mergeChunkHashes([]),
              deliveryOrder: [],
              completionOrder: [],
              events: [],
              maxConcurrency: 0,
              workerCount,
              elapsedMs: Math.max(0, performance.now() - startedAt),
            });
          })
          .catch(fail);
        return;
      }
      launch();
    });
  }
}
