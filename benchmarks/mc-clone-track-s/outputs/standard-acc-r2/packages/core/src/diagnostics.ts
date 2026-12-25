import { LOG_LEVEL_ORDER, Logger } from './log';
import type { LogEntry, LogLevel } from './log';

export class RingBuffer<T> {
  private buffer: T[] = [];
  total = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`RingBuffer 容量必须为正整数，实际: ${capacity}`);
    }
  }

  get size(): number {
    return this.buffer.length;
  }

  push(item: T): void {
    this.total++;
    this.buffer.push(item);
    if (this.buffer.length > this.capacity) this.buffer.shift();
  }

  toArray(): T[] {
    return [...this.buffer];
  }
}

export class DiagnosticCollector {
  readonly ring: RingBuffer<LogEntry>;

  constructor(ringSize = 500) {
    this.ring = new RingBuffer<LogEntry>(ringSize);
  }

  attach(logger: Logger): () => void {
    return logger.addSink((entry) => this.ring.push(entry));
  }

  entries(): LogEntry[] {
    return this.ring.toArray();
  }

  collect(minLevel: LogLevel = 'trace'): LogEntry[] {
    const min = LOG_LEVEL_ORDER[minLevel];
    return this.entries().filter((entry) => LOG_LEVEL_ORDER[entry.level] >= min);
  }

  report(): string {
    return this.entries()
      .map((entry) => JSON.stringify(entry))
      .join('\n');
  }
}
