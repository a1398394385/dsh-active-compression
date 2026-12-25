// ChunkStreamer：由 TicketManager 推导加载集合，预算加载、越界卸载同时清理世界与渲染资源、出生点预热。

import { LEVEL_BEHAVIOR, TicketManager, type ChunkRequirement, type Point2D, type Ticket, type TicketKind, type TicketLevel } from './tickets';

export interface StreamerWorld { removeChunk(cx: number, cz: number): void; }
export interface StreamerRenderer { removeChunk(cx: number, cz: number): void; }

export interface ChunkStreamerOptions {
  tickets: TicketManager;
  loadChunk: (cx: number, cz: number) => void;
  world: StreamerWorld;
  renderer?: StreamerRenderer;
  playerTicketId?: string;
  playerLevel?: TicketLevel;
  loadBudgetPerFrame?: number;
  origin?: Point2D;
}

export interface StreamerStats {
  loadedChunks: number;
  requiredChunks: number;
  queuedLoads: number;
  loadedThisFrame: number;
  unloadedThisFrame: number;
  totalLoaded: number;
  totalUnloaded: number;
  worldRemoveCalls: number;
  rendererRemoveCalls: number;
}

export interface StreamerUpdateResult {
  loaded: Array<[number, number]>;
  unloaded: Array<[number, number]>;
}

export class ChunkStreamer {
  readonly tickets: TicketManager;
  readonly loaded = new Set<string>();
  readonly stats: StreamerStats = {
    loadedChunks: 0, requiredChunks: 0, queuedLoads: 0, loadedThisFrame: 0, unloadedThisFrame: 0,
    totalLoaded: 0, totalUnloaded: 0, worldRemoveCalls: 0, rendererRemoveCalls: 0,
  };
  readonly playerTicketId: string;
  private readonly options: ChunkStreamerOptions;
  private readonly loadBudgetPerFrame: number;
  private readonly playerLevel: TicketLevel;
  private lastOrigin?: Point2D;

  constructor(options: ChunkStreamerOptions) {
    this.options = options;
    this.tickets = options.tickets;
    this.playerTicketId = options.playerTicketId ?? 'player';
    this.playerLevel = options.playerLevel ?? 'FULL';
    this.loadBudgetPerFrame = Math.max(1, Math.floor(options.loadBudgetPerFrame ?? 1));
    this.lastOrigin = options.origin;
  }

  private key(cx: number, cz: number): string { return `${cx},${cz}`; }

  private parseKey(key: string): [number, number] {
    const comma = key.indexOf(',');
    return [Number(key.slice(0, comma)), Number(key.slice(comma + 1))];
  }

  ensurePlayerTicket(x: number, z: number): Ticket {
    const existing = this.tickets.getTicket(this.playerTicketId);
    if (existing) return this.tickets.setTicket(this.playerTicketId, 'player', x, z, existing.level);
    return this.tickets.addTicket({ id: this.playerTicketId, kind: 'player', x, z, level: this.playerLevel });
  }

  updatePlayerPosition(x: number, z: number): void {
    const existing = this.tickets.getTicket(this.playerTicketId);
    if (!existing) this.ensurePlayerTicket(x, z);
    else this.tickets.moveTicket(this.playerTicketId, x, z);
    this.lastOrigin = { x, z };
  }

  prewarmSpawn(x: number, z: number, maxChunks = Infinity): number {
    this.updatePlayerPosition(x, z);
    const requirements = this.getRequirements();
    let loaded = 0;
    for (const requirement of requirements) {
      if (loaded >= maxChunks) break;
      const key = this.key(requirement.cx, requirement.cz);
      if (this.loaded.has(key)) continue;
      this.options.loadChunk(requirement.cx, requirement.cz);
      this.loaded.add(key);
      loaded++;
      this.stats.totalLoaded++;
    }
    this.refreshStats(requirements, loaded, 0, 0);
    return loaded;
  }

  update(frameBudget = this.loadBudgetPerFrame): StreamerUpdateResult {
    const budget = Math.max(0, Math.floor(frameBudget));
    const requirements = this.getRequirements();
    const requiredKeys = new Set<string>();
    for (const requirement of requirements) requiredKeys.add(this.key(requirement.cx, requirement.cz));
    const unloaded: Array<[number, number]> = [];
    for (const key of [...this.loaded]) {
      if (requiredKeys.has(key)) continue;
      const [cx, cz] = this.parseKey(key);
      this.loaded.delete(key);
      this.options.world.removeChunk(cx, cz);
      this.stats.worldRemoveCalls++;
      if (this.options.renderer) {
        this.options.renderer.removeChunk(cx, cz);
        this.stats.rendererRemoveCalls++;
      }
      this.stats.totalUnloaded++;
      unloaded.push([cx, cz]);
    }
    const loaded: Array<[number, number]> = [];
    for (const requirement of requirements) {
      if (loaded.length >= budget) break;
      const key = this.key(requirement.cx, requirement.cz);
      if (this.loaded.has(key)) continue;
      this.options.loadChunk(requirement.cx, requirement.cz);
      this.loaded.add(key);
      loaded.push([requirement.cx, requirement.cz]);
      this.stats.totalLoaded++;
    }
    this.refreshStats(requirements, loaded.length, unloaded.length, budget);
    return { loaded, unloaded };
  }

  unloadChunk(cx: number, cz: number): boolean {
    const key = this.key(cx, cz);
    if (!this.loaded.delete(key)) return false;
    this.options.world.removeChunk(cx, cz);
    this.stats.worldRemoveCalls++;
    if (this.options.renderer) {
      this.options.renderer.removeChunk(cx, cz);
      this.stats.rendererRemoveCalls++;
    }
    this.stats.totalUnloaded++;
    this.refreshStats(this.getRequirements(), 0, 1, this.loadBudgetPerFrame);
    return true;
  }

  clear(): void {
    for (const key of [...this.loaded]) {
      const [cx, cz] = this.parseKey(key);
      this.unloadChunk(cx, cz);
    }
    this.stats.loadedChunks = 0;
  }

  hasLoaded(cx: number, cz: number): boolean { return this.loaded.has(this.key(cx, cz)); }
  loadedKeys(): string[] { return [...this.loaded].sort(); }

  private getRequirements(): ChunkRequirement[] {
    return this.tickets.requirements(this.lastOrigin);
  }

  private refreshStats(requirements: ChunkRequirement[], loadedThisFrame: number, unloadedThisFrame: number, _budget: number): void {
    let queued = 0;
    for (const requirement of requirements) {
      if (!this.loaded.has(this.key(requirement.cx, requirement.cz))) queued++;
    }
    this.stats.loadedChunks = this.loaded.size;
    this.stats.requiredChunks = requirements.length;
    this.stats.queuedLoads = queued;
    this.stats.loadedThisFrame = loadedThisFrame;
    this.stats.unloadedThisFrame = unloadedThisFrame;
  }
}

export function ticketChunkBehavior(tickets: TicketManager, cx: number, cz: number): { blocks: boolean; entities: boolean } {
  const level = tickets.levelAt(cx, cz);
  return level === null ? { blocks: false, entities: false } : LEVEL_BEHAVIOR[level];
}
