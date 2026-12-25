import { LOG_LEVEL_ORDER, Logger, type LogEntry, type LogLevel } from "./log";

export class LogRingBuffer {
  total = 0;
  readonly capacity: number;
  private items: LogEntry[] = [];

  constructor(capacity: number) {
    this.capacity = capacity;
    if (!Number.isInteger(capacity) || capacity <= 0) throw new RangeError(`capacity 必须为正整数: ${capacity}`);
  }

  push(entry: LogEntry): void {
    this.total++;
    this.items.push(entry);
    if (this.items.length > this.capacity) this.items.shift();
  }

  get kept(): number {
    return this.items.length;
  }

  entries(): LogEntry[] {
    return this.items.slice();
  }
}

export interface DiagnosticSample {
  renderer?: unknown;
  world?: unknown;
  performance?: unknown;
  memory?: unknown;
}

export const DIAGNOSTIC_CATEGORIES = [
  "environment",
  "render",
  "world",
  "performance",
  "logs",
] as const;

export class DiagnosticCollector {
  readonly entries: LogEntry[] = [];
  private detachFn: (() => void) | null = null;
  private sample: DiagnosticSample = {};

  static attach(logger: Logger): DiagnosticCollector {
    const collector = new DiagnosticCollector();
    collector.detachFn = logger.addSink((entry) => collector.push(entry));
    return collector;
  }

  push(entry: LogEntry): void {
    this.entries.push(entry);
  }

  updateSample(sample: DiagnosticSample): void {
    this.sample = { ...this.sample, ...sample };
  }

  collect(minLevel: LogLevel = "trace"): string[] {
    const threshold = LOG_LEVEL_ORDER[minLevel];
    if (threshold === undefined) throw new RangeError(`非法日志级别: ${minLevel}`);
    return this.entries
      .filter((e) => LOG_LEVEL_ORDER[e.level] >= threshold)
      .map((e) => e.message);
  }

  snapshot(): Record<(typeof DIAGNOSTIC_CATEGORIES)[number], unknown> {
    return {
      environment: { platform: typeof navigator !== "undefined" ? navigator.userAgent : "node" },
      render: this.sample.renderer ?? null,
      world: this.sample.world ?? null,
      performance: { ...(this.sample.performance as Record<string, unknown> | undefined), memory: this.sample.memory ?? null },
      logs: this.entries.map((e) => ({ level: e.level, message: e.message, time: e.time })),
    };
  }

  toJSON(): string {
    return JSON.stringify(this.snapshot());
  }

  clear(): void {
    this.entries.length = 0;
  }

  detach(): void {
    this.detachFn?.();
    this.detachFn = null;
  }
}
