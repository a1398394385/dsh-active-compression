// Ticket 系统：玩家/传送/结构/传送门 ticket 推导区块加载等级与优先级排序，以及 20Hz 取刻派发。

export type TicketLevel = 'FULL' | 'BLOCK' | 'ENTITY';
export type TicketKind = 'player' | 'teleport' | 'structure' | 'portal';

export const TICKET_LEVELS: readonly TicketLevel[] = ['FULL', 'BLOCK', 'ENTITY'];
export const TICKET_LEVEL_RANK: Record<TicketLevel, number> = { FULL: 3, BLOCK: 2, ENTITY: 1 };
export const LEVEL_BEHAVIOR: Record<TicketLevel, { blocks: boolean; entities: boolean }> = {
  FULL: { blocks: true, entities: true },
  BLOCK: { blocks: true, entities: false },
  ENTITY: { blocks: false, entities: false },
};
export const UNLOADED_BEHAVIOR = { blocks: false, entities: false } as const;
export const DEFAULT_TICKET_RADII: Record<TicketKind, number> = { player: 2, teleport: 1, structure: 2, portal: 1 };

export interface Ticket {
  id: string;
  kind: TicketKind;
  x: number;
  z: number;
  level: TicketLevel;
  radius: number;
}

export interface TicketInput {
  id?: string;
  kind: TicketKind;
  x: number;
  z: number;
  level: TicketLevel;
  radius?: number;
}

export interface TicketManagerOptions {
  radii?: Partial<Record<TicketKind, number>>;
  defaultLevel?: TicketLevel;
}

export interface ChunkRequirement {
  cx: number;
  cz: number;
  level: TicketLevel;
  blocks: boolean;
  entities: boolean;
  distance: number;
  tickets: string[];
}

export interface RequirementBehavior {
  level: TicketLevel | null;
  blocks: boolean;
  entities: boolean;
}

export interface Point2D { x: number; z: number; }

function chunkKey(cx: number, cz: number): string { return `${cx},${cz}`; }

export class TicketManager {
  private readonly tickets = new Map<string, Ticket>();
  private nextId = 1;
  private readonly radii: Record<TicketKind, number>;

  constructor(options: TicketManagerOptions = {}) {
    this.radii = { ...DEFAULT_TICKET_RADII, ...options.radii };
  }

  get size(): number { return this.tickets.size; }

  addTicket(input: TicketInput): Ticket {
    const id = input.id ?? `${input.kind}-${this.nextId++}`;
    const radius = input.radius ?? this.radii[input.kind];
    const ticket: Ticket = { id, kind: input.kind, x: input.x, z: input.z, level: input.level, radius };
    this.tickets.set(id, ticket);
    return ticket;
  }

  setTicket(id: string, kind: TicketKind, x: number, z: number, level: TicketLevel, radius?: number): Ticket {
    const existing = this.tickets.get(id);
    const resolvedRadius = radius ?? existing?.radius ?? this.radii[kind];
    const ticket: Ticket = { id, kind, x, z, level, radius: resolvedRadius };
    this.tickets.set(id, ticket);
    return ticket;
  }

  moveTicket(id: string, x: number, z: number): boolean {
    const ticket = this.tickets.get(id);
    if (!ticket) return false;
    ticket.x = x; ticket.z = z;
    return true;
  }

  setLevel(id: string, level: TicketLevel): boolean {
    const ticket = this.tickets.get(id);
    if (!ticket) return false;
    ticket.level = level;
    return true;
  }

  removeTicket(id: string): boolean {
    return this.tickets.delete(id);
  }

  getTicket(id: string): Ticket | undefined { return this.tickets.get(id); }
  listTickets(): Ticket[] { return [...this.tickets.values()].sort((a, b) => a.id.localeCompare(b.id)); }
  clear(): void { this.tickets.clear(); }

  private originFor(origin?: Point2D): Point2D {
    if (origin) return origin;
    const players = [...this.tickets.values()].filter((ticket) => ticket.kind === 'player').sort((a, b) => a.id.localeCompare(b.id));
    if (players.length > 0) return { x: players[0]!.x, z: players[0]!.z };
    const first = [...this.tickets.values()].sort((a, b) => a.id.localeCompare(b.id))[0];
    return first ? { x: first.x, z: first.z } : { x: 0, z: 0 };
  }

  requirements(origin?: Point2D): ChunkRequirement[] {
    const anchor = this.originFor(origin);
    const map = new Map<string, { cx: number; cz: number; level: TicketLevel; tickets: Set<string> }>();
    for (const ticket of this.tickets.values()) {
      const centerCx = Math.floor(ticket.x / 16); const centerCz = Math.floor(ticket.z / 16);
      for (let dz = -ticket.radius; dz <= ticket.radius; dz++) {
        for (let dx = -ticket.radius; dx <= ticket.radius; dx++) {
          const cx = centerCx + dx; const cz = centerCz + dz;
          const key = chunkKey(cx, cz);
          const existing = map.get(key);
          if (!existing) {
            map.set(key, { cx, cz, level: ticket.level, tickets: new Set([ticket.id]) });
          } else {
            existing.tickets.add(ticket.id);
            if (TICKET_LEVEL_RANK[ticket.level] > TICKET_LEVEL_RANK[existing.level]) existing.level = ticket.level;
          }
        }
      }
    }
    const result: ChunkRequirement[] = [];
    for (const entry of map.values()) {
      const centerX = entry.cx * 16 + 8; const centerZ = entry.cz * 16 + 8;
      const dx = centerX - anchor.x; const dz = centerZ - anchor.z;
      const behavior = LEVEL_BEHAVIOR[entry.level];
      result.push({
        cx: entry.cx, cz: entry.cz, level: entry.level, blocks: behavior.blocks, entities: behavior.entities,
        distance: Math.hypot(dx, dz), tickets: [...entry.tickets].sort(),
      });
    }
    result.sort((a, b) => (TICKET_LEVEL_RANK[b.level] - TICKET_LEVEL_RANK[a.level]) || (a.distance - b.distance) || (a.cx - b.cx) || (a.cz - b.cz));
    return result;
  }

  levelAt(cx: number, cz: number): TicketLevel | null {
    let best: TicketLevel | null = null;
    for (const ticket of this.tickets.values()) {
      const centerCx = Math.floor(ticket.x / 16); const centerCz = Math.floor(ticket.z / 16);
      if (Math.abs(cx - centerCx) > ticket.radius || Math.abs(cz - centerCz) > ticket.radius) continue;
      if (best === null || TICKET_LEVEL_RANK[ticket.level] > TICKET_LEVEL_RANK[best]) best = ticket.level;
    }
    return best;
  }

  behaviorAt(cx: number, cz: number): RequirementBehavior {
    const level = this.levelAt(cx, cz);
    if (level === null) return { level: null, ...UNLOADED_BEHAVIOR };
    const behavior = LEVEL_BEHAVIOR[level];
    return { level, blocks: behavior.blocks, entities: behavior.entities };
  }
}

export interface TickDispatchStats {
  tick: number;
  full: number;
  block: number;
  entity: number;
  randomTicks: number;
  entityTicks: number;
}

export interface WorldTickerOptions {
  randomTickSpeed?: number;
  onRandomTick?: (requirement: ChunkRequirement, tick: number) => void;
  onEntityTick?: (requirement: ChunkRequirement, tick: number) => void;
}

export const WORLD_TICK_HZ = 20;
export const WORLD_TICK_DT = 1 / WORLD_TICK_HZ;

export class WorldTicker {
  readonly tickets: TicketManager;
  readonly randomTickSpeed: number;
  tickCount = 0;
  readonly stats = { totalRandomTicks: 0, totalEntityTicks: 0, last: null as TickDispatchStats | null };
  private readonly options: WorldTickerOptions;

  constructor(tickets: TicketManager, options: WorldTickerOptions = {}) {
    this.tickets = tickets;
    this.options = options;
    this.randomTickSpeed = Math.max(0, Math.floor(options.randomTickSpeed ?? 1));
  }

  tick(origin?: Point2D): TickDispatchStats {
    this.tickCount++;
    const requirements = this.tickets.requirements(origin);
    const stats: TickDispatchStats = { tick: this.tickCount, full: 0, block: 0, entity: 0, randomTicks: 0, entityTicks: 0 };
    for (const requirement of requirements) {
      if (requirement.level === 'FULL') stats.full++;
      else if (requirement.level === 'BLOCK') stats.block++;
      else stats.entity++;
      if (requirement.blocks) {
        for (let i = 0; i < this.randomTickSpeed; i++) {
          stats.randomTicks++;
          this.options.onRandomTick?.(requirement, this.tickCount);
        }
      }
      if (requirement.entities) {
        stats.entityTicks++;
        this.options.onEntityTick?.(requirement, this.tickCount);
      }
    }
    this.stats.totalRandomTicks += stats.randomTicks;
    this.stats.totalEntityTicks += stats.entityTicks;
    this.stats.last = stats;
    return stats;
  }

  runTicks(count: number, origin?: Point2D): TickDispatchStats[] {
    const results: TickDispatchStats[] = [];
    for (let i = 0; i < count; i++) results.push(this.tick(origin));
    return results;
  }
}
