// 诊断采集：环形缓冲丢最旧并累计 total，按级别过滤，输出可 JSON 序列化诊断报告。

import { LOG_LEVEL_NAMES, LOG_LEVELS, Logger, type LogEntry, type LogLevelName } from './log';

export class RingBuffer<T> {
  readonly capacity: number;
  total = 0;
  private items: T[] = [];

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new RangeError(`环形缓冲容量必须为正整数: ${capacity}`);
    this.capacity = capacity;
  }

  push(item: T): void {
    this.items.push(item);
    this.total++;
    if (this.items.length > this.capacity) this.items.shift();
  }

  get size(): number {
    return this.items.length;
  }

  toArray(): T[] {
    return [...this.items];
  }
}

export class DiagnosticCollector {
  readonly ring: RingBuffer<LogEntry>;
  private readonly logger: Logger;
  private readonly detachSink: () => void;

  private constructor(logger: Logger, ringSize: number) {
    this.logger = logger;
    this.ring = new RingBuffer<LogEntry>(ringSize);
    this.detachSink = logger.addSink((entry) => this.ring.push(entry));
  }

  static attach(logger: Logger, ringSize?: number): DiagnosticCollector {
    return new DiagnosticCollector(logger, ringSize ?? logger.ringSize);
  }

  total(): number {
    return this.ring.total;
  }

  kept(): number {
    return this.ring.size;
  }

  collect(minLevel?: LogLevelName): string[] {
    const min = minLevel ? LOG_LEVELS[minLevel] : 0;
    return this.ring.toArray().filter((entry) => LOG_LEVELS[entry.level] >= min).map((entry) => entry.message);
  }

  report(): Record<string, unknown> {
    return {
      level: this.logger.getLevel(),
      levels: [...LOG_LEVEL_NAMES],
      entries: this.ring.toArray(),
      ring: { capacity: this.ring.capacity, kept: this.ring.size, total: this.ring.total },
      jsonVersion: 1,
    };
  }

  toJSON(): string {
    return JSON.stringify(this.report());
  }

  detach(): void {
    this.detachSink();
  }
}
