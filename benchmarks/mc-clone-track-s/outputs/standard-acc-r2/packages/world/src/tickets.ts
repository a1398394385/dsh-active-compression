export type TicketKind = 'player' | 'teleport' | 'structure' | 'portal';
export type LoadLevel = 'FULL' | 'BLOCK' | 'ENTITY';

export interface ChunkTicket {
  id: string;
  kind: TicketKind;
  cx: number;
  cz: number;
  radius: number;
  level: LoadLevel;
}

export interface ChunkRequirement {
  cx: number;
  cz: number;
  level: LoadLevel;
  distanceSq: number;
  ticketId: string;
  kind: TicketKind;
}

export interface LoadFlags {
  blocks: boolean;
  entities: boolean;
}

export const LOAD_LEVEL_RANK: Readonly<Record<LoadLevel, number>> = Object.freeze({
  FULL: 3,
  BLOCK: 2,
  ENTITY: 1,
});

export function ticketLoadFlags(level: LoadLevel | null | undefined): LoadFlags {
  if (level === 'FULL') return { blocks: true, entities: true };
  if (level === 'BLOCK') return { blocks: true, entities: false };
  return { blocks: false, entities: false };
}

export class TicketManager {
  private readonly tickets = new Map<string, ChunkTicket>();

  addTicket(ticket: ChunkTicket): this {
    if (!ticket.id) throw new Error('ticket 缺少 id');
    if (!Number.isInteger(ticket.cx) || !Number.isInteger(ticket.cz)) throw new Error(`ticket 坐标必须为整数: ${ticket.id}`);
    if (!Number.isInteger(ticket.radius) || ticket.radius < 0) throw new Error(`ticket 半径非法: ${ticket.id}`);
    if (!(ticket.level in LOAD_LEVEL_RANK)) throw new Error(`ticket 等级非法: ${String(ticket.level)}`);
    this.tickets.set(ticket.id, { ...ticket });
    return this;
  }

  moveTicket(id: string, cx: number, cz: number, radius?: number, level?: LoadLevel): this {
    const existing = this.tickets.get(id);
    if (!existing) throw new Error(`未知 ticket: ${id}`);
    const next: ChunkTicket = {
      ...existing,
      cx,
      cz,
      radius: radius ?? existing.radius,
      level: level ?? existing.level,
    };
    return this.addTicket(next);
  }

  upgradeTicket(id: string, level: LoadLevel): this {
    const existing = this.tickets.get(id);
    if (!existing) throw new Error(`未知 ticket: ${id}`);
    return this.addTicket({ ...existing, level });
  }

  removeTicket(id: string): boolean {
    return this.tickets.delete(id);
  }

  getTicket(id: string): ChunkTicket | null {
    const ticket = this.tickets.get(id);
    return ticket ? { ...ticket } : null;
  }

  listTickets(): ChunkTicket[] {
    return [...this.tickets.values()].map((ticket) => ({ ...ticket }));
  }

  clear(): void {
    this.tickets.clear();
  }

  levelAt(cx: number, cz: number): LoadLevel | null {
    const req = this.requirementAt(cx, cz);
    return req ? req.level : null;
  }

  requirementAt(cx: number, cz: number): ChunkRequirement | null {
    let best: ChunkRequirement | null = null;
    for (const ticket of this.tickets.values()) {
      const dx = cx - ticket.cx;
      const dz = cz - ticket.cz;
      if (Math.abs(dx) > ticket.radius || Math.abs(dz) > ticket.radius) continue;
      const candidate: ChunkRequirement = {
        cx,
        cz,
        level: ticket.level,
        distanceSq: dx * dx + dz * dz,
        ticketId: ticket.id,
        kind: ticket.kind,
      };
      if (!best || compareCandidate(candidate, best) < 0) best = candidate;
    }
    return best;
  }

  requirements(): ChunkRequirement[] {
    const byChunk = new Map<string, ChunkRequirement>();
    for (const ticket of this.tickets.values()) {
      for (let dz = -ticket.radius; dz <= ticket.radius; dz++) {
        for (let dx = -ticket.radius; dx <= ticket.radius; dx++) {
          const cx = ticket.cx + dx;
          const cz = ticket.cz + dz;
          const key = `${cx},${cz}`;
          const candidate: ChunkRequirement = {
            cx,
            cz,
            level: ticket.level,
            distanceSq: dx * dx + dz * dz,
            ticketId: ticket.id,
            kind: ticket.kind,
          };
          const existing = byChunk.get(key);
          if (!existing || compareCandidate(candidate, existing) < 0) byChunk.set(key, candidate);
        }
      }
    }
    return [...byChunk.values()].sort(compareRequirement);
  }
}

function compareCandidate(a: ChunkRequirement, b: ChunkRequirement): number {
  const rankDiff = LOAD_LEVEL_RANK[b.level] - LOAD_LEVEL_RANK[a.level];
  if (rankDiff !== 0) return rankDiff;
  if (a.distanceSq !== b.distanceSq) return a.distanceSq - b.distanceSq;
  if (a.ticketId !== b.ticketId) return a.ticketId < b.ticketId ? -1 : 1;
  return 0;
}

export function compareRequirement(a: ChunkRequirement, b: ChunkRequirement): number {
  const rankDiff = LOAD_LEVEL_RANK[b.level] - LOAD_LEVEL_RANK[a.level];
  if (rankDiff !== 0) return rankDiff;
  if (a.distanceSq !== b.distanceSq) return a.distanceSq - b.distanceSq;
  if (a.cx !== b.cx) return a.cx - b.cx;
  if (a.cz !== b.cz) return a.cz - b.cz;
  return 0;
}

export const WORLD_TICKER_HZ = 20;

export interface WorldTickerCallbacks {
  onRandomTick?: (requirement: ChunkRequirement) => void;
  onEntityTick?: (requirement: ChunkRequirement) => void;
}

export class WorldTicker {
  readonly hz = WORLD_TICKER_HZ;
  readonly intervalMs = 1000 / WORLD_TICKER_HZ;
  tickCount = 0;
  readonly randomTickCounts = new Map<string, number>();
  readonly entityTickCounts = new Map<string, number>();

  constructor(
    readonly tickets: TicketManager,
    private readonly callbacks: WorldTickerCallbacks = {},
  ) {}

  private record(map: Map<string, number>, key: string): void {
    map.set(key, (map.get(key) ?? 0) + 1);
  }

  tick(): number {
    const requirements = this.tickets.requirements();
    for (const req of requirements) {
      const key = `${req.cx},${req.cz}`;
      const flags = ticketLoadFlags(req.level);
      if (flags.blocks) {
        this.record(this.randomTickCounts, key);
        this.callbacks.onRandomTick?.(req);
      }
      if (flags.entities) {
        this.record(this.entityTickCounts, key);
        this.callbacks.onEntityTick?.(req);
      }
    }
    this.tickCount++;
    return requirements.length;
  }

  advance(ticks: number): number {
    for (let i = 0; i < ticks; i++) this.tick();
    return this.tickCount;
  }

  randomTicksFor(cx: number, cz: number): number {
    return this.randomTickCounts.get(`${cx},${cz}`) ?? 0;
  }

  entityTicksFor(cx: number, cz: number): number {
    return this.entityTickCounts.get(`${cx},${cz}`) ?? 0;
  }
}
