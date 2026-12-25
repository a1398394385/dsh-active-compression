import { packLong } from '@mc/math';

export interface ScheduledTickEntry {
  x: number;
  y: number;
  z: number;
  tick: number;
  priority: number;
  seq: number;
}

export class ScheduledTickQueue {
  private entries: ScheduledTickEntry[] = [];
  private readonly byPos = new Map<number, ScheduledTickEntry>();
  private nextSeq = 0;

  get size(): number {
    return this.entries.length;
  }

  private key(x: number, y: number, z: number): number {
    return packLong(x, y, z);
  }

  has(x: number, y: number, z: number): boolean {
    return this.byPos.has(this.key(x, y, z));
  }

  can(x: number, y: number, z: number): boolean {
    return this.has(x, y, z);
  }

  canSchedule(x: number, y: number, z: number): boolean {
    return this.has(x, y, z);
  }

  schedule(x: number, y: number, z: number, tick: number, priority = 0): this {
    const key = this.key(x, y, z);
    const existing = this.byPos.get(key);
    if (existing) {
      if (tick > existing.tick || (tick === existing.tick && priority <= existing.priority)) {
        return this;
      }
      this.entries = this.entries.filter((entry) => entry !== existing);
      this.byPos.delete(key);
    }
    const entry: ScheduledTickEntry = { x, y, z, tick, priority, seq: this.nextSeq++ };
    this.entries.push(entry);
    this.byPos.set(key, entry);
    return this;
  }

  pollDue(currentTick: number): ScheduledTickEntry[] {
    const due = this.entries.filter((entry) => entry.tick <= currentTick);
    due.sort((a, b) => a.tick - b.tick || b.priority - a.priority || a.seq - b.seq);
    for (const entry of due) this.byPos.delete(this.key(entry.x, entry.y, entry.z));
    this.entries = this.entries.filter((entry) => entry.tick > currentTick);
    return due;
  }

  clear(): void {
    this.entries = [];
    this.byPos.clear();
  }
}
