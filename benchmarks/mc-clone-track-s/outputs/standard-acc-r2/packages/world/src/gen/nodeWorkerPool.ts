import { Worker } from 'node:worker_threads';
import { WorldGenerator } from './generator';
import { hashChunkColumn } from '../chunkHash';
import type { ChunkExecutor } from './workerPool';

export class SingleThreadExecutor implements ChunkExecutor {
  private readonly generator: WorldGenerator;

  constructor(readonly seed: number) {
    this.generator = new WorldGenerator(seed);
  }

  async execute(cx: number, cz: number): Promise<string> {
    const column = this.generator.generateChunk(cx, cz);
    return hashChunkColumn(column, cx, cz);
  }

  close(): void {}
}

interface PendingTask {
  cx: number;
  cz: number;
  resolve: (hash: string) => void;
  reject: (error: unknown) => void;
}

export class NodeWorkerExecutor implements ChunkExecutor {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly pending = new Map<number, { task: PendingTask; worker: Worker }>();
  private readonly queue: PendingTask[] = [];
  private nextId = 1;
  private closed = false;

  constructor(
    readonly seed: number,
    readonly workerCount: number,
    workerScript: string,
  ) {
    if (!Number.isInteger(workerCount) || workerCount < 1) {
      throw new RangeError(`非法 worker 数量: ${workerCount}`);
    }
    for (let i = 0; i < workerCount; i++) {
      const worker = new Worker(workerScript);
      worker.on('message', (message: { id: number; hash?: string; error?: string }) => {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (entry.worker === worker) this.idle.push(worker);
        if (message.error) entry.task.reject(new Error(message.error));
        else entry.task.resolve(message.hash ?? '');
        this.dispatch();
      });
      worker.on('error', (error) => {
        for (const [id, entry] of [...this.pending.entries()]) {
          if (entry.worker === worker) {
            this.pending.delete(id);
            entry.task.reject(error);
          }
        }
      });
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  execute(cx: number, cz: number): Promise<string> {
    if (this.closed) return Promise.reject(new Error('NodeWorkerExecutor 已关闭'));
    return new Promise<string>((resolve, reject) => {
      this.queue.push({ cx, cz, resolve, reject });
      this.dispatch();
    });
  }

  private dispatch(): void {
    while (!this.closed && this.idle.length > 0 && this.queue.length > 0) {
      const worker = this.idle.pop()!;
      const task = this.queue.shift()!;
      const id = this.nextId++;
      this.pending.set(id, { task, worker });
      worker.postMessage({ id, seed: this.seed, cx: task.cx, cz: task.cz });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const task of this.queue.splice(0)) task.reject(new Error('NodeWorkerExecutor 已关闭'));
    for (const entry of this.pending.values()) entry.task.reject(new Error('NodeWorkerExecutor 已关闭'));
    this.pending.clear();
    await Promise.all(this.workers.map((worker) => worker.terminate()));
  }
}
