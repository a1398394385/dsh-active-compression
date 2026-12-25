// 分级日志器：日志等级过滤、环形缓冲与可插拔 sink 通路。

export type LogLevelName = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVEL_NAMES: readonly LogLevelName[] = ['trace', 'debug', 'info', 'warn', 'error'];

export const LOG_LEVELS: Record<LogLevelName, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
};

export interface LogEntry {
  level: LogLevelName;
  message: string;
  time: number;
  scope?: string;
}

export type LogSink = (entry: LogEntry) => void;

export class Logger {
  readonly ringSize: number;
  readonly ring: LogEntry[] = [];
  private level: LogLevelName = 'info';
  private readonly sinks = new Set<LogSink>();
  private clock = 0;

  constructor(ringSize = 200) {
    this.ringSize = ringSize;
  }

  setLevel(level: LogLevelName): void {
    this.level = level;
  }

  getLevel(): LogLevelName {
    return this.level;
  }

  addSink(sink: LogSink): () => void {
    this.sinks.add(sink);
    return () => {
      this.sinks.delete(sink);
    };
  }

  log(level: LogLevelName, message: string, scope?: string): LogEntry | null {
    if (LOG_LEVELS[level] < LOG_LEVELS[this.level]) return null;
    const entry: LogEntry = { level, message, time: ++this.clock };
    if (scope !== undefined) entry.scope = scope;
    this.ring.push(entry);
    if (this.ring.length > this.ringSize) this.ring.shift();
    for (const sink of [...this.sinks]) sink(entry);
    return entry;
  }

  trace(message: string, scope?: string): LogEntry | null {
    return this.log('trace', message, scope);
  }

  debug(message: string, scope?: string): LogEntry | null {
    return this.log('debug', message, scope);
  }

  info(message: string, scope?: string): LogEntry | null {
    return this.log('info', message, scope);
  }

  warn(message: string, scope?: string): LogEntry | null {
    return this.log('warn', message, scope);
  }

  error(message: string, scope?: string): LogEntry | null {
    return this.log('error', message, scope);
  }
}
