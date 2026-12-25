// 错误边界与崩溃报告：统一 6 字段报告、快照钩子与可插拔全局监听注册。

export interface ErrorContext {
  state?: string;
  where?: string;
  renderDistance?: number;
  [key: string]: unknown;
}

export interface ErrorReport {
  message: string;
  stack: string;
  time: number;
  state: string;
  context: ErrorContext;
  snapshot: unknown;
}

export type SnapshotProvider = () => unknown;

let snapshotProvider: SnapshotProvider | null = null;

export function setSnapshotProvider(provider: SnapshotProvider | null): void {
  snapshotProvider = provider;
}

export function capture(input: unknown, context: ErrorContext = {}, now: number = Date.now()): ErrorReport {
  const error = input instanceof Error ? input : null;
  const message = error ? error.message : String(input);
  const stack = error?.stack ?? `Error: ${message}`;
  let snapshot: unknown = null;
  if (snapshotProvider) {
    try {
      snapshot = snapshotProvider();
    } catch (snapshotError) {
      snapshot = { providerError: snapshotError instanceof Error ? snapshotError.message : String(snapshotError) };
    }
  }
  return {
    message,
    stack,
    time: now,
    state: typeof context.state === 'string' ? context.state : 'Unknown',
    context,
    snapshot,
  };
}

export function renderText(report: ErrorReport): string {
  const snapshotText = JSON.stringify(report.snapshot ?? null);
  return [
    `错误消息: ${report.message}`,
    `游戏状态: ${report.state}`,
    `发生时间: ${report.time}`,
    `上下文: ${JSON.stringify(report.context)}`,
    `堆栈信息: ${report.stack}`,
    `世界快照: ${snapshotText}`,
    '恢复建议: 点击重新加载恢复游戏；若问题持续可导出上方崩溃报告。',
  ].join('\n');
}

export interface ErrorTarget {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener?(type: string, listener: (event: unknown) => void): void;
}

export interface InstallOptions {
  context?: ErrorContext | (() => ErrorContext);
  state?: () => string;
  now?: () => number;
  onError?: (report: ErrorReport) => void;
}

export function install(target: ErrorTarget, options: InstallOptions = {}): () => void {
  let active = true;
  const handle = (input: unknown, where: string): void => {
    if (!active) return;
    try {
      const base = typeof options.context === 'function' ? options.context() : options.context ?? {};
      const context: ErrorContext = { ...base, where };
      if (options.state) context.state = options.state();
      const report = capture(input, context, options.now ? options.now() : Date.now());
      options.onError?.(report);
    } catch {
      // 错误监听器自身抛错时必须止血，禁止递归触发全局边界
    }
  };
  const handleError = (event: unknown): void => {
    const value = event as { error?: unknown; message?: unknown } | null;
    handle(value?.error ?? value?.message ?? '未知错误', 'global.error');
  };
  const handleRejection = (event: unknown): void => {
    const value = event as { reason?: unknown } | null;
    handle(value?.reason ?? '未处理的 Promise 拒绝', 'global.unhandledrejection');
  };
  target.addEventListener('error', handleError);
  target.addEventListener('unhandledrejection', handleRejection);
  return () => {
    active = false;
    target.removeEventListener?.('error', handleError);
    target.removeEventListener?.('unhandledrejection', handleRejection);
  };
}
