export interface ScopeStat {
  last: number;
  avg: number;
  max: number;
  calls: number;
}

interface InternalStat {
  last: number;
  total: number;
  max: number;
  calls: number;
}

export class Profiler {
  private readonly now: () => number;
  private active = new Map<string, number>();
  private stats = new Map<string, InternalStat>();

  constructor(now?: () => number) {
    this.now =
      now ??
      (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  }

  begin(name: string): void {
    this.active.set(name, this.now());
  }

  end(name: string): number | undefined {
    const start = this.active.get(name);
    if (start === undefined) return undefined;
    this.active.delete(name);
    const elapsed = this.now() - start;
    this.record(name, elapsed);
    return elapsed;
  }

  record(name: string, ms: number): void {
    const existing = this.stats.get(name);
    if (!existing) {
      this.stats.set(name, { last: ms, total: ms, max: ms, calls: 1 });
      return;
    }
    existing.last = ms;
    existing.total += ms;
    existing.max = Math.max(existing.max, ms);
    existing.calls++;
  }

  time<T>(name: string, fn: () => T): T {
    this.begin(name);
    try {
      return fn();
    } finally {
      this.end(name);
    }
  }

  get(name: string): ScopeStat | undefined {
    const s = this.stats.get(name);
    if (!s) return undefined;
    return { last: s.last, avg: s.total / s.calls, max: s.max, calls: s.calls };
  }

  snapshot(): Record<string, ScopeStat> {
    const out: Record<string, ScopeStat> = {};
    for (const name of [...this.stats.keys()].sort()) {
      const stat = this.get(name);
      if (stat) out[name] = stat;
    }
    return out;
  }

  reset(): void {
    this.active.clear();
    this.stats.clear();
  }
}

