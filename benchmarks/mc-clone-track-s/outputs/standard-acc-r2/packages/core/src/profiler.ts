export interface ScopeStat {
  last: number;
  avg: number;
  max: number;
  calls: number;
}

interface ScopeAccumulator {
  last: number;
  total: number;
  max: number;
  calls: number;
}

function now(): number {
  if (typeof performance !== 'undefined') return performance.now();
  return Date.now();
}

export class Profiler {
  private readonly scopes = new Map<string, ScopeAccumulator>();
  private readonly openScopes = new Map<string, number>();

  begin(scope: string): void {
    this.openScopes.set(scope, now());
  }

  end(scope: string): number {
    const started = this.openScopes.get(scope);
    if (started === undefined) throw new Error(`性能打点未开始: ${scope}`);
    this.openScopes.delete(scope);
    const elapsed = now() - started;
    this.record(scope, elapsed);
    return elapsed;
  }

  record(scope: string, ms: number): void {
    const acc = this.scopes.get(scope);
    if (!acc) {
      this.scopes.set(scope, { last: ms, total: ms, max: ms, calls: 1 });
      return;
    }
    acc.last = ms;
    acc.total += ms;
    acc.max = Math.max(acc.max, ms);
    acc.calls++;
  }

  time<T>(scope: string, fn: () => T): T {
    this.begin(scope);
    try {
      return fn();
    } finally {
      this.end(scope);
    }
  }

  get(scope: string): ScopeStat | undefined {
    const acc = this.scopes.get(scope);
    if (!acc) return undefined;
    return {
      last: acc.last,
      avg: acc.total / acc.calls,
      max: acc.max,
      calls: acc.calls,
    };
  }

  snapshot(): Record<string, ScopeStat> {
    const result: Record<string, ScopeStat> = {};
    for (const [scope, acc] of this.scopes) {
      result[scope] = {
        last: acc.last,
        avg: acc.total / acc.calls,
        max: acc.max,
        calls: acc.calls,
      };
    }
    return result;
  }

  reset(): void {
    this.scopes.clear();
    this.openScopes.clear();
  }
}
