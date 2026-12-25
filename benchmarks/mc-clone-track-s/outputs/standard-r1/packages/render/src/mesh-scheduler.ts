import type { MeshData } from "./mesher";

export const ALL_SECTION_INDICES: readonly number[] = Array.from({ length: 24 }, (_, i) => i);

export interface MeshSchedulerOptions {
  maxSectionsPerFrame?: number;
  maxMsPerFrame?: number;
  buildSection: (cx: number, cz: number, sectionIndex: number) => MeshData | null;
  uploadSection: (cx: number, cz: number, sectionIndex: number, mesh: MeshData | null) => void;
  removeChunk?: (cx: number, cz: number) => void;
}

interface DirtyChunk {
  cx: number;
  cz: number;
  sections: number[];
  sectionSet: Set<number>;
}

export interface RebuildResult {
  builtSections: number;
  elapsedMs: number;
  meshQueue: number;
}

export class MeshScheduler {
  private readonly maxSectionsPerFrame: number;
  private readonly maxMsPerFrame: number;
  private readonly buildSection: MeshSchedulerOptions["buildSection"];
  private readonly uploadSection: MeshSchedulerOptions["uploadSection"];
  private readonly removeChunkCallback?: MeshSchedulerOptions["removeChunk"];
  private readonly dirtyChunks = new Map<string, DirtyChunk>();
  private queuedSections = 0;
  lastMeshMs = 0;
  lastBuiltSections = 0;
  totalBuiltSections = 0;
  cancelledSections = 0;

  constructor(options: MeshSchedulerOptions) {
    this.maxSectionsPerFrame = Math.max(1, options.maxSectionsPerFrame ?? 2);
    this.maxMsPerFrame = Math.max(0.1, options.maxMsPerFrame ?? 4);
    this.buildSection = options.buildSection;
    this.uploadSection = options.uploadSection;
    this.removeChunkCallback = options.removeChunk;
  }

  get meshQueue(): number {
    return this.queuedSections;
  }

  get pendingChunks(): number {
    return this.dirtyChunks.size;
  }

  markChunkDirty(cx: number, cz: number, sections: readonly number[] = ALL_SECTION_INDICES): void {
    const key = `${cx},${cz}`;
    let entry = this.dirtyChunks.get(key);
    if (!entry) {
      entry = { cx, cz, sections: [], sectionSet: new Set<number>() };
      this.dirtyChunks.set(key, entry);
    }
    for (const sectionIndex of sections) {
      if (!Number.isInteger(sectionIndex) || sectionIndex < 0 || sectionIndex >= 24) continue;
      if (entry.sectionSet.has(sectionIndex)) continue;
      entry.sectionSet.add(sectionIndex);
      entry.sections.push(sectionIndex);
      this.queuedSections++;
    }
  }

  removeChunk(cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    const entry = this.dirtyChunks.get(key);
    if (entry) {
      this.queuedSections -= entry.sections.length;
      this.cancelledSections += entry.sections.length;
      this.dirtyChunks.delete(key);
    }
    this.removeChunkCallback?.(cx, cz);
  }

  clear(): void {
    for (const key of [...this.dirtyChunks.keys()]) {
      const entry = this.dirtyChunks.get(key)!;
      this.cancelledSections += entry.sections.length;
      this.removeChunkCallback?.(entry.cx, entry.cz);
    }
    this.dirtyChunks.clear();
    this.queuedSections = 0;
  }

  hasPendingChunk(cx: number, cz: number): boolean {
    return this.dirtyChunks.has(`${cx},${cz}`);
  }

  rebuildDirty(): RebuildResult {
    const start = performance.now();
    let built = 0;
    while (built < this.maxSectionsPerFrame && this.dirtyChunks.size > 0) {
      const first = this.dirtyChunks.values().next().value as DirtyChunk | undefined;
      if (!first) break;
      const sectionIndex = first.sections.shift();
      if (sectionIndex === undefined) {
        this.dirtyChunks.delete(`${first.cx},${first.cz}`);
        continue;
      }
      first.sectionSet.delete(sectionIndex);
      this.queuedSections = Math.max(0, this.queuedSections - 1);
      if (first.sections.length === 0) {
        this.dirtyChunks.delete(`${first.cx},${first.cz}`);
      }
      const mesh = this.buildSection(first.cx, first.cz, sectionIndex);
      this.uploadSection(first.cx, first.cz, sectionIndex, mesh);
      built++;
      this.totalBuiltSections++;
      const elapsed = performance.now() - start;
      if (elapsed >= this.maxMsPerFrame) break;
    }
    this.lastMeshMs = Math.max(0, performance.now() - start);
    this.lastBuiltSections = built;
    return { builtSections: built, elapsedMs: this.lastMeshMs, meshQueue: this.queuedSections };
  }
}
