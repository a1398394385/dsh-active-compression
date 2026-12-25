export type TicketType = "player" | "teleport" | "structure" | "portal";
export type TicketLevel = "FULL" | "BLOCK" | "ENTITY";

export const TICKET_LEVEL_RANK: Record<TicketLevel, number> = {
  FULL: 3,
  BLOCK: 2,
  ENTITY: 1,
};

export interface Ticket {
  id: string;
  type: TicketType;
  cx: number;
  cz: number;
  level: TicketLevel;
  radiusChunks?: number;
}

export interface TicketRequirement {
  cx: number;
  cz: number;
  level: TicketLevel;
  distance: number;
  ticketIds: string[];
}

export interface ChunkGate {
  level: TicketLevel | null;
  loaded: boolean;
  blocks: boolean;
  entities: boolean;
}

export function gateForLevel(level: TicketLevel | null | undefined): ChunkGate {
  if (level === "FULL") return { level: "FULL", loaded: true, blocks: true, entities: true };
  if (level === "BLOCK") return { level: "BLOCK", loaded: true, blocks: true, entities: false };
  if (level === "ENTITY") return { level: "ENTITY", loaded: true, blocks: false, entities: false };
  return { level: null, loaded: false, blocks: false, entities: false };
}

export function compareRequirements(a: TicketRequirement, b: TicketRequirement): number {
  const rankDiff = TICKET_LEVEL_RANK[b.level] - TICKET_LEVEL_RANK[a.level];
  if (rankDiff !== 0) return rankDiff;
  if (a.distance !== b.distance) return a.distance - b.distance;
  if (a.cx !== b.cx) return a.cx - b.cx;
  if (a.cz !== b.cz) return a.cz - b.cz;
  return 0;
}

export class TicketManager {
  private readonly tickets = new Map<string, Ticket>();

  constructor(initialTickets: readonly Ticket[] = []) {
    for (const ticket of initialTickets) this.addTicket(ticket);
  }

  addTicket(ticket: Ticket): void {
    this.tickets.set(ticket.id, { ...ticket });
  }

  add(ticket: Ticket): void {
    this.addTicket(ticket);
  }

  getTicket(id: string): Ticket | undefined {
    const ticket = this.tickets.get(id);
    return ticket ? { ...ticket } : undefined;
  }

  listTickets(): Ticket[] {
    return [...this.tickets.values()].map((ticket) => ({ ...ticket }));
  }

  moveTicket(id: string, cx: number, cz: number): boolean {
    const ticket = this.tickets.get(id);
    if (!ticket) return false;
    ticket.cx = cx;
    ticket.cz = cz;
    return true;
  }

  move(id: string, cx: number, cz: number): boolean {
    return this.moveTicket(id, cx, cz);
  }

  setTicketLevel(id: string, level: TicketLevel): boolean {
    const ticket = this.tickets.get(id);
    if (!ticket) return false;
    ticket.level = level;
    return true;
  }

  setLevel(id: string, level: TicketLevel): boolean {
    return this.setTicketLevel(id, level);
  }

  removeTicket(id: string): boolean {
    return this.tickets.delete(id);
  }

  remove(id: string): boolean {
    return this.removeTicket(id);
  }

  clear(): void {
    this.tickets.clear();
  }

  getDemandSet(): TicketRequirement[] {
    const merged = new Map<string, TicketRequirement>();
    for (const ticket of this.tickets.values()) {
      const radius = Math.max(0, Math.floor(ticket.radiusChunks ?? 0));
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const cx = ticket.cx + dx;
          const cz = ticket.cz + dz;
          const distance = Math.hypot(dx, dz);
          const key = `${cx},${cz}`;
          const existing = merged.get(key);
          if (!existing) {
            merged.set(key, {
              cx,
              cz,
              level: ticket.level,
              distance,
              ticketIds: [ticket.id],
            });
            continue;
          }
          if (!existing.ticketIds.includes(ticket.id)) existing.ticketIds.push(ticket.id);
          if (TICKET_LEVEL_RANK[ticket.level] > TICKET_LEVEL_RANK[existing.level]) {
            existing.level = ticket.level;
          }
          if (distance < existing.distance) existing.distance = distance;
        }
      }
    }
    return [...merged.values()]
      .map((requirement) => {
        requirement.ticketIds.sort();
        return requirement;
      })
      .sort(compareRequirements);
  }

  getRequirements(): TicketRequirement[] {
    return this.getDemandSet();
  }

  levelFor(cx: number, cz: number): TicketLevel | null {
    const requirement = this.getDemandSet().find((item) => item.cx === cx && item.cz === cz);
    return requirement ? requirement.level : null;
  }

  gateForChunk(cx: number, cz: number): ChunkGate {
    return gateForLevel(this.levelFor(cx, cz));
  }
}

export interface WorldTickerOptions {
  tickets: TicketManager;
  tickRateHz?: number;
  blockTick?: (requirement: TicketRequirement, tickNumber: number) => void;
  entityTick?: (requirement: TicketRequirement, tickNumber: number) => void;
}

export interface WorldTickerStats {
  ticks: number;
  blockTicks: Record<TicketLevel | "NONE", number>;
  entityTicks: Record<TicketLevel | "NONE", number>;
}

export class WorldTicker {
  readonly tickets: TicketManager;
  readonly tickRateHz: number;
  private readonly blockTick?: WorldTickerOptions["blockTick"];
  private readonly entityTick?: WorldTickerOptions["entityTick"];
  tickNumber = 0;
  readonly stats: WorldTickerStats = {
    ticks: 0,
    blockTicks: { FULL: 0, BLOCK: 0, ENTITY: 0, NONE: 0 },
    entityTicks: { FULL: 0, BLOCK: 0, ENTITY: 0, NONE: 0 },
  };

  constructor(options: WorldTickerOptions) {
    this.tickets = options.tickets;
    this.tickRateHz = options.tickRateHz ?? 20;
    this.blockTick = options.blockTick;
    this.entityTick = options.entityTick;
  }

  tick(): { tick: number; blockTicks: number; entityTicks: number } {
    this.tickNumber++;
    this.stats.ticks++;
    let blockTicks = 0;
    let entityTicks = 0;
    for (const requirement of this.tickets.getDemandSet()) {
      const gate = gateForLevel(requirement.level);
      if (gate.blocks) {
        this.stats.blockTicks[requirement.level]++;
        blockTicks++;
        this.blockTick?.(requirement, this.tickNumber);
      }
      if (gate.entities) {
        this.stats.entityTicks[requirement.level]++;
        entityTicks++;
        this.entityTick?.(requirement, this.tickNumber);
      }
    }
    return { tick: this.tickNumber, blockTicks, entityTicks };
  }

  runTicks(count: number): void {
    for (let i = 0; i < count; i++) this.tick();
  }
}
