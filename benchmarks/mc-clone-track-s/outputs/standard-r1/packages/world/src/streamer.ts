import { CHUNK_SIZE } from "@mc/core";
import { floorDiv } from "@mc/math";
import { TicketManager, type TicketRequirement } from "./tickets";

export interface ChunkStreamerOptions<TC = unknown> {
  tickets: TicketManager;
  loadChunk: (cx: number, cz: number) => TC;
  unloadChunk?: (cx: number, cz: number, chunk: TC | undefined) => void;
  worldRemoveChunk?: (cx: number, cz: number) => void;
  rendererRemoveChunk?: (cx: number, cz: number) => void;
  onLoad?: (cx: number, cz: number, chunk: TC) => void;
  onUnload?: (cx: number, cz: number, chunk: TC | undefined) => void;
  sectionCountFor?: (chunk: TC) => number;
  maxChunksPerFrame?: number;
  playerTicketId?: string;
  playerRadiusChunks?: number;
}

export interface ChunkStreamerStats {
  loads: number;
  unloads: number;
  worldRemoved: number;
  rendererRemoved: number;
  frames: number;
  maxLoaded: number;
  maxGpuSections: number;
}

export class ChunkStreamer<TC = unknown> {
  readonly tickets: TicketManager;
  readonly maxChunksPerFrame: number;
  readonly playerTicketId: string;
  readonly playerRadiusChunks: number;
  readonly stats: ChunkStreamerStats = {
    loads: 0,
    unloads: 0,
    worldRemoved: 0,
    rendererRemoved: 0,
    frames: 0,
    maxLoaded: 0,
    maxGpuSections: 0,
  };
  private readonly chunks = new Map<string, TC>();
  private readonly options: ChunkStreamerOptions<TC>;
  private gpuSectionCount = 0;
  private desired: TicketRequirement[] = [];
  private pending: TicketRequirement[] = [];
  private dirty = true;
  private unloadedLast = 0;

  constructor(options: ChunkStreamerOptions<TC>) {
    this.options = options;
    this.tickets = options.tickets;
    this.maxChunksPerFrame = Math.max(1, Math.floor(options.maxChunksPerFrame ?? 1));
    this.playerTicketId = options.playerTicketId ?? "player";
    this.playerRadiusChunks = Math.max(0, Math.floor(options.playerRadiusChunks ?? 2));
    if (!this.tickets.getTicket(this.playerTicketId)) {
      this.tickets.addTicket({
        id: this.playerTicketId,
        type: "player",
        cx: 0,
        cz: 0,
        level: "FULL",
        radiusChunks: this.playerRadiusChunks,
      });
    }
  }

  get loadedChunks(): number {
    return this.chunks.size;
  }

  get gpuSections(): number {
    return this.gpuSectionCount;
  }

  get pendingCount(): number {
    if (this.dirty) this.refresh();
    return this.pending.length;
  }

  hasChunk(cx: number, cz: number): boolean {
    return this.chunks.has(`${cx},${cz}`);
  }

  getChunk(cx: number, cz: number): TC | undefined {
    return this.chunks.get(`${cx},${cz}`);
  }

  loadedKeys(): string[] {
    return [...this.chunks.keys()].sort();
  }

  setPlayerPosition(worldX: number, worldZ: number): void {
    const cx = floorDiv(Math.floor(worldX), CHUNK_SIZE);
    const cz = floorDiv(Math.floor(worldZ), CHUNK_SIZE);
    const existing = this.tickets.getTicket(this.playerTicketId);
    if (!existing) {
      this.tickets.addTicket({
        id: this.playerTicketId,
        type: "player",
        cx,
        cz,
        level: "FULL",
        radiusChunks: this.playerRadiusChunks,
      });
    } else {
      if (existing.cx === cx && existing.cz === cz) return;
      this.tickets.moveTicket(this.playerTicketId, cx, cz);
    }
    this.dirty = true;
    this.refresh();
  }

  private refresh(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.desired = this.tickets.getDemandSet();
    const desiredKeys = new Set(this.desired.map((req) => `${req.cx},${req.cz}`));
    let unloaded = 0;
    for (const key of [...this.chunks.keys()]) {
      if (desiredKeys.has(key)) continue;
      this.unloadKey(key);
      unloaded++;
    }
    this.unloadedLast = unloaded;
    this.pending = [];
    for (const req of this.desired) {
      if (!this.chunks.has(`${req.cx},${req.cz}`)) this.pending.push(req);
    }
  }

  private loadRequirement(requirement: TicketRequirement): void {
    const key = `${requirement.cx},${requirement.cz}`;
    if (this.chunks.has(key)) return;
    const chunk = this.options.loadChunk(requirement.cx, requirement.cz);
    this.chunks.set(key, chunk);
    const sections = Math.max(0, Math.floor(this.options.sectionCountFor?.(chunk) ?? 0));
    this.gpuSectionCount += sections;
    this.stats.loads++;
    if (this.chunks.size > this.stats.maxLoaded) this.stats.maxLoaded = this.chunks.size;
    if (this.gpuSectionCount > this.stats.maxGpuSections) {
      this.stats.maxGpuSections = this.gpuSectionCount;
    }
    this.options.onLoad?.(requirement.cx, requirement.cz, chunk);
  }

  private unloadKey(key: string): void {
    const chunk = this.chunks.get(key);
    const [cx, cz] = key.split(",").map(Number) as [number, number];
    const sections = Math.max(0, Math.floor(this.options.sectionCountFor?.(chunk as TC) ?? 0));
    this.gpuSectionCount = Math.max(0, this.gpuSectionCount - sections);
    this.chunks.delete(key);
    this.stats.unloads++;
    this.options.unloadChunk?.(cx, cz, chunk);
    this.options.worldRemoveChunk?.(cx, cz);
    this.stats.worldRemoved++;
    this.options.rendererRemoveChunk?.(cx, cz);
    this.stats.rendererRemoved++;
    this.options.onUnload?.(cx, cz, chunk);
  }

  reconcileUnloads(): number {
    this.dirty = true;
    this.refresh();
    return this.unloadedLast;
  }

  warmupSpawn(): number {
    this.dirty = true;
    this.refresh();
    let loaded = 0;
    for (const requirement of this.pending) {
      const key = `${requirement.cx},${requirement.cz}`;
      if (this.chunks.has(key)) continue;
      this.loadRequirement(requirement);
      loaded++;
    }
    this.pending = this.pending.filter((req) => !this.chunks.has(`${req.cx},${req.cz}`));
    return loaded;
  }

  step(): { loaded: number; unloaded: number; pending: number } {
    this.stats.frames++;
    if (this.dirty) this.refresh();
    const unloaded = this.unloadedLast;
    this.unloadedLast = 0;
    if (this.pending.length === 0) {
      return { loaded: 0, unloaded, pending: 0 };
    }
    let loaded = 0;
    while (loaded < this.maxChunksPerFrame && this.pending.length > 0) {
      const requirement = this.pending.shift()!;
      const key = `${requirement.cx},${requirement.cz}`;
      if (this.chunks.has(key)) continue;
      this.loadRequirement(requirement);
      loaded++;
    }
    return { loaded, unloaded, pending: this.pending.length };
  }

  clear(): void {
    for (const key of [...this.chunks.keys()]) this.unloadKey(key);
    this.desired = [];
    this.pending = [];
    this.dirty = false;
  }
}
