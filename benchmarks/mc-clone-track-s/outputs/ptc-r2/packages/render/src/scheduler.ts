// 区块网格调度器：脏 section 队列、每帧 section/时间双预算、增量上传与取消清理。

import type { ChunkColumn } from '@mc/world';
import type { TextureAtlas } from './atlas';
import { meshChunkSection, type MeshAccess, type MeshPool, type SectionMesh } from './mesher';

export interface MeshSchedulerOptions {
  getChunk: (cx: number, cz: number) => ChunkColumn | undefined;
  getAccess: () => MeshAccess;
  onSectionMeshed: (cx: number, cz: number, sectionIndex: number, mesh: SectionMesh, chunk: ChunkColumn) => void;
  onSectionRemoved?: (cx: number, cz: number, sectionIndex: number) => void;
  maxSectionsPerFrame?: number;
  timeBudgetMs?: number;
  greedy?: boolean;
  ao?: boolean;
  smoothLighting?: boolean;
  atlas?: TextureAtlas;
  pool?: MeshPool;
  now?: () => number;
}

export interface SchedulerStats {
  meshQueue: number;
  lastMeshMs: number;
  lastMeshCpuMs: number;
  lastUploadMs: number;
  lastFrameBuilt: number;
  builtSections: number;
  cancelled: number;
  pendingChunks: number;
  queuedSections: number;
}

export interface RebuildResult {
  built: number;
  lastMeshMs: number;
  queue: number;
}

export interface SchedulerDebugState {
  queued: string[];
  pendingChunks: string[];
  builtSections: string[];
}

interface SectionTask { key: string; cx: number; cz: number; sectionIndex: number; }

function chunkKeyOf(cx: number, cz: number): string { return `${cx},${cz}`; }
function sectionKeyOf(cx: number, cz: number, sectionIndex: number): string { return `${cx},${cz}#${sectionIndex}`; }

export class MeshScheduler {
  readonly stats: SchedulerStats = {
    meshQueue: 0, lastMeshMs: 0, lastMeshCpuMs: 0, lastUploadMs: 0, lastFrameBuilt: 0, builtSections: 0, cancelled: 0, pendingChunks: 0, queuedSections: 0,
  };
  private readonly queue: SectionTask[] = [];
  private readonly taskKeys = new Set<string>();
  private readonly pendingChunks = new Map<string, { cx: number; cz: number }>();
  private readonly builtKeys = new Map<string, { cx: number; cz: number; sectionIndex: number }>();
  private readonly options: MeshSchedulerOptions;
  private maxSectionsPerFrame: number;
  private timeBudgetMs: number;

  constructor(options: MeshSchedulerOptions) {
    this.options = options;
    this.maxSectionsPerFrame = Math.max(1, options.maxSectionsPerFrame ?? 3);
    this.timeBudgetMs = Math.max(0.5, options.timeBudgetMs ?? 3.5);
  }

  setBudget(maxSectionsPerFrame: number, timeBudgetMs: number): void {
    this.maxSectionsPerFrame = Math.max(1, Math.floor(maxSectionsPerFrame));
    this.timeBudgetMs = Math.max(0.5, timeBudgetMs);
  }

  markChunkDirty(cx: number, cz: number): void {
    this.cancelChunkTasks(cx, cz);
    this.pendingChunks.set(chunkKeyOf(cx, cz), { cx, cz });
    this.flushPending();
    this.refreshQueueStats();
  }

  markSectionDirty(cx: number, cz: number, sectionIndex: number): void {
    const key = sectionKeyOf(cx, cz, sectionIndex);
    if (this.taskKeys.has(key)) return;
    this.queue.push({ key, cx, cz, sectionIndex });
    this.taskKeys.add(key);
    this.refreshQueueStats();
  }

  rebuildDirty(): RebuildResult {
    this.flushPending();
    const now = this.options.now ?? (() => performance.now());
    const started = now();
    let built = 0; let meshCpuMs = 0; let uploadMs = 0;
    while (this.queue.length > 0 && built < this.maxSectionsPerFrame) {
      if (built > 0 && now() - started >= this.timeBudgetMs) break;
      const task = this.queue.shift()!;
      this.taskKeys.delete(task.key);
      const chunk = this.options.getChunk(task.cx, task.cz);
      if (!chunk) { this.stats.cancelled++; continue; }
      const meshStarted = now();
      const mesh = meshChunkSection(chunk, task.sectionIndex, this.options.getAccess(), {
        atlas: this.options.atlas,
        greedy: this.options.greedy,
        ao: this.options.ao,
        smoothLighting: this.options.smoothLighting,
        pool: this.options.pool,
      });
      meshCpuMs += Math.max(0, now() - meshStarted);
      const uploadStarted = now();
      const builtKey = sectionKeyOf(task.cx, task.cz, task.sectionIndex);
      if (mesh.quads > 0) {
        this.builtKeys.set(builtKey, { cx: task.cx, cz: task.cz, sectionIndex: task.sectionIndex });
        this.options.onSectionMeshed(task.cx, task.cz, task.sectionIndex, mesh, chunk);
      } else if (this.builtKeys.delete(builtKey)) {
        this.options.onSectionRemoved?.(task.cx, task.cz, task.sectionIndex);
      }
      uploadMs += Math.max(0, now() - uploadStarted);
      built++;
      this.stats.builtSections++;
    }
    const elapsed = Math.max(0, now() - started);
    this.stats.lastFrameBuilt = built;
    this.stats.lastMeshMs = elapsed;
    this.stats.lastMeshCpuMs = meshCpuMs;
    this.stats.lastUploadMs = uploadMs;
    this.refreshQueueStats();
    return { built, lastMeshMs: elapsed, queue: this.stats.meshQueue };
  }

  removeChunk(cx: number, cz: number): void {
    const pendingKey = chunkKeyOf(cx, cz);
    if (this.pendingChunks.delete(pendingKey)) this.stats.cancelled++;
    this.cancelChunkTasks(cx, cz);
    const prefix = `${cx},${cz}#`;
    for (const [key, entry] of [...this.builtKeys]) {
      if (!key.startsWith(prefix)) continue;
      this.builtKeys.delete(key);
      this.options.onSectionRemoved?.(entry.cx, entry.cz, entry.sectionIndex);
    }
    this.refreshQueueStats();
  }

  clear(): void {
    this.stats.cancelled += this.queue.length + this.pendingChunks.size;
    this.queue.length = 0;
    this.taskKeys.clear();
    this.pendingChunks.clear();
    for (const entry of this.builtKeys.values()) {
      this.options.onSectionRemoved?.(entry.cx, entry.cz, entry.sectionIndex);
    }
    this.builtKeys.clear();
    this.stats.lastFrameBuilt = 0;
    this.stats.lastMeshMs = 0;
    this.refreshQueueStats();
  }

  debugState(): SchedulerDebugState {
    return {
      queued: [...this.taskKeys].sort(),
      pendingChunks: [...this.pendingChunks.keys()].sort(),
      builtSections: [...this.builtKeys.keys()].sort(),
    };
  }

  private cancelChunkTasks(cx: number, cz: number): void {
    const prefix = `${cx},${cz}#`;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const task = this.queue[i]!;
      if (task.cx !== cx || task.cz !== cz) continue;
      this.queue.splice(i, 1);
      this.taskKeys.delete(task.key);
      this.stats.cancelled++;
    }
    // 兼容任务键以 chunk 前缀记录时的清理校验。
    for (const key of [...this.taskKeys]) {
      if (key.startsWith(prefix)) { this.taskKeys.delete(key); this.stats.cancelled++; }
    }
  }

  private flushPending(): void {
    for (const [pendingKey, position] of [...this.pendingChunks]) {
      const chunk = this.options.getChunk(position.cx, position.cz);
      if (!chunk) continue;
      const sections = new Set<number>();
      for (let s = 0; s < chunk.sections.length; s++) {
        const section = chunk.sections[s];
        if (section && section.nonAirCount > 0) sections.add(s);
      }
      const builtPrefix = `${position.cx},${position.cz}#`;
      for (const key of this.builtKeys.keys()) {
        if (key.startsWith(builtPrefix)) sections.add(Number(key.slice(builtPrefix.length)));
      }
      for (const sectionIndex of [...sections].sort((a, b) => a - b)) {
        const key = sectionKeyOf(position.cx, position.cz, sectionIndex);
        if (this.taskKeys.has(key)) continue;
        this.queue.push({ key, cx: position.cx, cz: position.cz, sectionIndex });
        this.taskKeys.add(key);
      }
      this.pendingChunks.delete(pendingKey);
    }
  }

  private refreshQueueStats(): void {
    this.stats.queuedSections = this.queue.length;
    this.stats.pendingChunks = this.pendingChunks.size;
    this.stats.meshQueue = this.queue.length + this.pendingChunks.size;
  }
}