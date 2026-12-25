export interface ScheduledTick {
  x: number;
  y: number;
  z: number;
  tick: number;
  priority: number;
  seq: number;
  type?: string;
  data?: unknown;
}

export interface TickScheduleInput {
  x: number;
  y: number;
  z: number;
  tick: number;
  priority?: number;
  seq?: number;
  type?: string;
  data?: unknown;
}

function assertCoord(value: number, label: string): void {
  if (!Number.isInteger(value)) throw new RangeError(`${label} 必须为整数: ${value}`);
}

function compareTicks(a: ScheduledTick, b: ScheduledTick): number {
  return a.tick - b.tick || b.priority - a.priority || a.seq - b.seq;
}

export class ScheduledTickQueue {
  private entries: ScheduledTick[] = [];
  private nextSeq = 0;

  get size(): number {
    return this.entries.length;
  }

  private keyOf(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  schedule(input: TickScheduleInput): ScheduledTick {
    assertCoord(input.x, "x");
    assertCoord(input.y, "y");
    assertCoord(input.z, "z");
    if (!Number.isInteger(input.tick) || input.tick < 0) {
      throw new RangeError(`tick 必须为非负整数: ${input.tick}`);
    }
    const priority = input.priority ?? 0;
    if (!Number.isInteger(priority)) throw new RangeError(`priority 必须为整数: ${priority}`);
    let seq: number;
    if (input.seq !== undefined) {
      if (!Number.isInteger(input.seq) || input.seq < 0) {
        throw new RangeError(`seq 必须为非负整数: ${input.seq}`);
      }
      seq = input.seq;
      if (seq > this.nextSeq) this.nextSeq = seq;
    } else {
      seq = ++this.nextSeq;
    }
    const key = this.keyOf(input.x, input.y, input.z);
    const existing = this.entries.find(
      (entry) => this.keyOf(entry.x, entry.y, entry.z) === key,
    );
    if (existing) {
      if (input.tick < existing.tick) {
        existing.tick = input.tick;
        existing.priority = priority;
        existing.seq = seq;
        existing.type = input.type;
        existing.data = input.data;
      }
      return existing;
    }
    const entry: ScheduledTick = {
      x: input.x,
      y: input.y,
      z: input.z,
      tick: input.tick,
      priority,
      seq,
      type: input.type,
      data: input.data,
    };
    this.entries.push(entry);
    return entry;
  }

  has(x: number, y: number, z: number): boolean {
    const key = this.keyOf(x, y, z);
    return this.entries.some((entry) => this.keyOf(entry.x, entry.y, entry.z) === key);
  }

  canSchedule(x: number, y: number, z: number): boolean {
    return !this.has(x, y, z);
  }

  can(x: number, y: number, z: number): boolean {
    return this.canSchedule(x, y, z);
  }

  pollDue(tick: number, limit = Number.POSITIVE_INFINITY): ScheduledTick[] {
    if (!Number.isFinite(tick)) throw new RangeError(`非法 tick: ${tick}`);
    const due: ScheduledTick[] = [];
    const remaining: ScheduledTick[] = [];
    for (const entry of this.entries) {
      if (entry.tick <= tick) due.push(entry);
      else remaining.push(entry);
    }
    due.sort(compareTicks);
    const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : due.length;
    const picked = due.slice(0, max);
    this.entries = [...remaining, ...due.slice(max)];
    return picked;
  }

  clear(): void {
    this.entries = [];
  }
}

