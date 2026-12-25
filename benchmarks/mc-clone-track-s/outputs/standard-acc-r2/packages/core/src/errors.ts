export interface CrashReport {
  message: string;
  stack: string;
  time: string;
  state: string;
  context: Record<string, unknown>;
  snapshot: unknown;
}

type SnapshotProvider = () => unknown;

let snapshotProvider: SnapshotProvider | null = null;

export function setSnapshotProvider(provider: SnapshotProvider | null): void {
  snapshotProvider = provider;
}

export function captureError(
  input: unknown,
  state = 'Unknown',
  context: Record<string, unknown> = {},
): CrashReport {
  const error = input instanceof Error ? input : null;
  const message = error ? error.message : String(input);
  const stack = error?.stack ?? `NonError: ${message}`;
  return {
    message,
    stack,
    time: new Date().toISOString(),
    state,
    context,
    snapshot: snapshotProvider ? snapshotProvider() : null,
  };
}

export function renderText(report: CrashReport): string {
  const snapshotText = report.snapshot === null || report.snapshot === undefined
    ? '无'
    : JSON.stringify(report.snapshot);
  return [
    '=== MC WORLD 崩溃报告 ===',
    `时间: ${report.time}`,
    `状态: ${report.state}`,
    `错误: ${report.message}`,
    `堆栈:\n${report.stack}`,
    `上下文: ${JSON.stringify(report.context)}`,
    `世界快照: ${snapshotText}`,
  ].join('\n');
}

export interface CrashEventTarget {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface CrashHandlerOptions {
  target: CrashEventTarget;
  onCrash: (report: CrashReport, text: string) => void;
  getState?: () => string;
  getContext?: () => Record<string, unknown>;
}

export function installCrashHandler(options: CrashHandlerOptions): () => void {
  let handling = false;
  const handle = (input: unknown, where: string): void => {
    if (handling) return;
    handling = true;
    try {
      const state = options.getState ? options.getState() : 'Unknown';
      const baseContext = options.getContext ? options.getContext() : {};
      const report = captureError(input, state, { ...baseContext, where });
      options.onCrash(report, renderText(report));
    } catch {
      // 崩溃处理器自身抛错时不再向外递归，避免二次崩溃循环
    } finally {
      handling = false;
    }
  };
  const onError = (event: unknown): void => {
    const record = event as { error?: unknown; message?: string } | null;
    const input = record && 'error' in record ? record.error : record?.message ?? '未知错误';
    handle(input, 'error');
  };
  const onRejection = (event: unknown): void => {
    const record = event as { reason?: unknown } | null;
    handle(record?.reason ?? '未处理的 Promise 拒绝', 'unhandledrejection');
  };
  options.target.addEventListener('error', onError);
  options.target.addEventListener('unhandledrejection', onRejection);
  return () => {
    options.target.removeEventListener('error', onError);
    options.target.removeEventListener('unhandledrejection', onRejection);
  };
}
