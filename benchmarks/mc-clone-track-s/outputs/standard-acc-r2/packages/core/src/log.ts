export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVELS: readonly LogLevel[] = ['trace', 'debug', 'info', 'warn', 'error'];

export const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
};

export interface LogEntry {
  time: number;
  level: LogLevel;
  scope: string;
  message: string;
  data?: unknown;
}

export type LogSink = (entry: LogEntry) => void;

class LogRing<T> {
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

export class Logger {
  readonly ring: LogRing<LogEntry>;
  private minLevel: LogLevel = 'info';
  private readonly sinks = new Set<LogSink>();

  constructor(ringSize = 200) {
    this.ring = new LogRing<LogEntry>(ringSize);
  }

  setLevel(level: LogLevel): this {
    this.minLevel = level;
    return this;
  }

  getLevel(): LogLevel {
    return this.minLevel;
  }

  addSink(sink: LogSink): () => void {
    this.sinks.add(sink);
    return () => {
      this.sinks.delete(sink);
    };
  }

  removeSink(sink: LogSink): void {
    this.sinks.delete(sink);
  }

  log(level: LogLevel, scope: string, message: string, data?: unknown): void {
    if (LOG_LEVEL_ORDER[level] < LOG_LEVEL_ORDER[this.minLevel]) return;
    const entry: LogEntry = { time: Date.now(), level, scope, message, data };
    this.ring.push(entry);
    for (const sink of [...this.sinks]) sink(entry);
  }

  trace(scope: string, message: string, data?: unknown): void {
    this.log('trace', scope, message, data);
  }

  debug(scope: string, message: string, data?: unknown): void {
    this.log('debug', scope, message, data);
  }

  info(scope: string, message: string, data?: unknown): void {
    this.log('info', scope, message, data);
  }

  warn(scope: string, message: string, data?: unknown): void {
    this.log('warn', scope, message, data);
  }

  error(scope: string, message: string, data?: unknown): void {
    this.log('error', scope, message, data);
  }
}
