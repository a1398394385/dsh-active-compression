import { floorDiv } from '@mc/math';
import type { ChunkColumn } from './chunk';
import type { LoadLevel, TicketManager } from './tickets';
import type { World } from './world';

export interface StreamerWorld {
  getChunk(cx: number, cz: number): ChunkColumn | null;
  gen(cx: number, cz: number): number;
  removeChunk(cx: number, cz: number): boolean;
}

export interface StreamerRenderer {
  addChunk(cx: number, cz: number, column: ChunkColumn, world: World): void;
  removeChunk(cx: number, cz: number): void;
  getMeshStats(): { chunks: number; sections: number; quads: number; triangles: number };
  readonly stats: { meshQueue: number };
}

export interface ChunkStreamerOptions {
  chunksPerFrame?: number;
  maxMeshQueue?: number;
}

export interface ChunkStreamerStats {
  loadedChunks: number;
  gpuSections: number;
  gpuChunks: number;
  pendingQueue: number;
  requirements: number;
  loadedTotal: number;
  unloadedTotal: number;
}

export class ChunkStreamer {
  readonly chunksPerFrame: number;
  readonly maxMeshQueue: number;
  readonly loadedChunks = new Set<string>();
  loadedTotal = 0;
  unloadedTotal = 0;
  private lastRequirements: string[] = [];

  constructor(
    private readonly world: StreamerWorld,
    private readonly renderer: StreamerRenderer,
    readonly tickets: TicketManager,
    options: ChunkStreamerOptions = {},
  ) {
    this.chunksPerFrame = Math.max(1, Math.floor(options.chunksPerFrame ?? 1));
    this.maxMeshQueue = Math.max(1, Math.floor(options.maxMeshQueue ?? 48));
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private parseKey(key: string): [number, number] {
    const comma = key.indexOf(',');
    return [Number(key.slice(0, comma)), Number(key.slice(comma + 1))];
  }

  addPlayerTicket(id: string, x: number, z: number, radius: number, level: LoadLevel = 'FULL'): void {
    const cx = floorDiv(Math.floor(x), 16);
    const cz = floorDiv(Math.floor(z), 16);
    const existing = this.tickets.getTicket(id);
    if (existing) {
      this.tickets.moveTicket(id, cx, cz, radius, level);
    } else {
      this.tickets.addTicket({ id, kind: 'player', cx, cz, radius, level });
    }
  }

  updatePlayerPosition(id: string, x: number, z: number, radius?: number, level?: LoadLevel): boolean {
    const cx = floorDiv(Math.floor(x), 16);
    const cz = floorDiv(Math.floor(z), 16);
    const existing = this.tickets.getTicket(id);
    if (!existing) throw new Error(`未知玩家 ticket: ${id}`);
    if (existing.cx === cx && existing.cz === cz && (radius === undefined || radius === existing.radius) && (level === undefined || level === existing.level)) {
      return false;
    }
    this.tickets.moveTicket(id, cx, cz, radius, level);
    return true;
  }

  loadChunkNow(cx: number, cz: number): boolean {
    const key = this.key(cx, cz);
    if (this.loadedChunks.has(key)) return false;
    this.world.gen(cx, cz);
    const column = this.world.getChunk(cx, cz);
    if (!column) throw new Error(`区块生成失败: ${key}`);
    this.renderer.addChunk(cx, cz, column, this.world as unknown as World);
    this.loadedChunks.add(key);
    this.loadedTotal++;
    return true;
  }

  unloadChunk(cx: number, cz: number): boolean {
    const key = this.key(cx, cz);
    if (!this.loadedChunks.has(key)) return false;
    this.world.removeChunk(cx, cz);
    this.renderer.removeChunk(cx, cz);
    this.loadedChunks.delete(key);
    this.unloadedTotal++;
    return true;
  }

  prewarm(centerCx: number, centerCz: number, radius: number): number {
    const order: Array<{ cx: number; cz: number; distanceSq: number }> = [];
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        order.push({ cx: centerCx + dx, cz: centerCz + dz, distanceSq: dx * dx + dz * dz });
      }
    }
    order.sort((a, b) => a.distanceSq - b.distanceSq || a.cx - b.cx || a.cz - b.cz);
    let loaded = 0;
    for (const item of order) {
      if (this.loadChunkNow(item.cx, item.cz)) loaded++;
    }
    return loaded;
  }

  tick(): { loaded: number; unloaded: number; requirements: number } {
    const requirements = this.tickets.requirements();
    const requiredKeys = new Set(requirements.map((req) => this.key(req.cx, req.cz)));
    this.lastRequirements = requirements.map((req) => this.key(req.cx, req.cz));
    let unloaded = 0;
    for (const key of [...this.loadedChunks]) {
      if (requiredKeys.has(key)) continue;
      const [cx, cz] = this.parseKey(key);
      if (this.unloadChunk(cx, cz)) unloaded++;
    }
    let loaded = 0;
    if (this.renderer.stats.meshQueue < this.maxMeshQueue) {
      for (const req of requirements) {
        if (loaded >= this.chunksPerFrame) break;
        const key = this.key(req.cx, req.cz);
        if (this.loadedChunks.has(key)) continue;
        if (this.loadChunkNow(req.cx, req.cz)) loaded++;
      }
    }
    return { loaded, unloaded, requirements: requirements.length };
  }

  stats(): ChunkStreamerStats {
    const mesh = this.renderer.getMeshStats();
    return {
      loadedChunks: this.loadedChunks.size,
      gpuSections: mesh.sections,
      gpuChunks: mesh.chunks,
      pendingQueue: this.renderer.stats.meshQueue,
      requirements: this.lastRequirements.length,
      loadedTotal: this.loadedTotal,
      unloadedTotal: this.unloadedTotal,
    };
  }

  getLoadedChunkKeys(): string[] {
    return [...this.loadedChunks];
  }

  clear(): void {
    for (const key of [...this.loadedChunks]) {
      const [cx, cz] = this.parseKey(key);
      this.unloadChunk(cx, cz);
    }
  }
}
