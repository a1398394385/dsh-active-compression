// 作用域计时打点器：begin/end/record/time/get/snapshot/reset 与帧时间 p95 统计。

export interface ScopeStat {
  last: number;
  avg: number;
  max: number;
  calls: number;
}

export interface FrameStats {
  samples: number;
  avgMs: number;
  p95Ms: number;
  fps: number;
}

export interface ProfilerSnapshot {
  scopes: Record<string, ScopeStat>;
  frames: FrameStats;
}

function nowMs(): number {
  return performance.now();
}

export class Profiler {
  private readonly stats = new Map<string, ScopeStat>();
  private readonly starts = new Map<string, number>();
  private readonly renderSamples: number[] = [];

  begin(scope: string): void {
    this.starts.set(scope, nowMs());
  }

  end(scope: string): number {
    const started = this.starts.get(scope);
    const elapsed = started === undefined ? 0 : nowMs() - started;
    this.starts.delete(scope);
    this.record(scope, elapsed);
    return elapsed;
  }

  record(scope: string, ms: number): void {
    const safeMs = Number.isFinite(ms) && ms >= 0 ? ms : 0;
    const previous = this.stats.get(scope);
    if (!previous) {
      this.stats.set(scope, { last: safeMs, avg: safeMs, max: safeMs, calls: 1 });
    } else {
      previous.last = safeMs;
      previous.calls++;
      previous.avg += (safeMs - previous.avg) / previous.calls;
      if (safeMs > previous.max) previous.max = safeMs;
    }
    if (scope === 'render') {
      this.renderSamples.push(safeMs);
      if (this.renderSamples.length > 120) this.renderSamples.shift();
    }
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
    const stat = this.stats.get(scope);
    return stat ? { ...stat } : undefined;
  }

  snapshot(): ProfilerSnapshot {
    const scopes: Record<string, ScopeStat> = {};
    for (const [name, stat] of this.stats) scopes[name] = { ...stat };
    const samples = this.renderSamples.length;
    const avgMs = samples > 0 ? this.renderSamples.reduce((a, b) => a + b, 0) / samples : 0;
    const sorted = [...this.renderSamples].sort((a, b) => a - b);
    const p95Ms = samples > 0 ? sorted[Math.min(samples - 1, Math.floor(samples * 0.95))] ?? 0 : 0;
    const fps = avgMs > 0 ? 1000 / avgMs : 0;
    return { scopes, frames: { samples, avgMs, p95Ms, fps } };
  }

  reset(): void {
    this.stats.clear();
    this.starts.clear();
    this.renderSamples.length = 0;
  }
}
