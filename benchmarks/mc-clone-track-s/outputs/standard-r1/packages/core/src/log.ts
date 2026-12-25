export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

export const LOG_LEVEL_ORDER: Readonly<Record<LogLevel, number>> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
};

export interface LogEntry {
  level: LogLevel;
  message: string;
  time: number;
  fields?: Record<string, unknown>;
}

export type LogSink = (entry: LogEntry) => void;

export class Logger {
  readonly ringSize: number;
  ring: LogEntry[] = [];
  private minLevel = LOG_LEVEL_ORDER.info;
  private sinks = new Set<LogSink>();

  constructor(ringSize = 10) {
    if (!Number.isInteger(ringSize) || ringSize <= 0) throw new RangeError(`ringSize 必须为正整数: ${ringSize}`);
    this.ringSize = ringSize;
  }

  setLevel(level: LogLevel | number): void {
    if (typeof level === "number") {
      if (!Number.isFinite(level)) throw new RangeError(`非法日志级别: ${level}`);
      this.minLevel = level;
      return;
    }
    const order = LOG_LEVEL_ORDER[level];
    if (order === undefined) throw new RangeError(`非法日志级别: ${level}`);
    this.minLevel = order;
  }

  getLevel(): LogLevel {
    const found = (Object.keys(LOG_LEVEL_ORDER) as LogLevel[]).find(
      (key) => LOG_LEVEL_ORDER[key] === this.minLevel,
    );
    return found ?? "trace";
  }

  addSink(sink: LogSink): () => void {
    this.sinks.add(sink);
    return () => {
      this.sinks.delete(sink);
    };
  }

  private emit(level: LogLevel, message: string, fields?: Record<string, unknown>): void {
    if (LOG_LEVEL_ORDER[level] < this.minLevel) return;
    const entry: LogEntry = { level, message, time: Date.now(), fields };
    this.ring.push(entry);
    if (this.ring.length > this.ringSize) this.ring.shift();
    for (const sink of [...this.sinks]) sink(entry);
  }

  trace(message: string, fields?: Record<string, unknown>): void {
    this.emit("trace", message, fields);
  }
  debug(message: string, fields?: Record<string, unknown>): void {
    this.emit("debug", message, fields);
  }
  info(message: string, fields?: Record<string, unknown>): void {
    this.emit("info", message, fields);
  }
  warn(message: string, fields?: Record<string, unknown>): void {
    this.emit("warn", message, fields);
  }
  error(message: string, fields?: Record<string, unknown>): void {
    this.emit("error", message, fields);
  }
}

