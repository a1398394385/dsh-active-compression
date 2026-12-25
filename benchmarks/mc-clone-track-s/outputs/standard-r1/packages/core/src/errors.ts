export interface ErrorReport {
  message: string;
  stack: string;
  time: number;
  state: string;
  context: Record<string, unknown>;
  snapshot: unknown;
}

export type SnapshotProvider = () => unknown;

let snapshotProvider: SnapshotProvider | null = null;

export function setSnapshotProvider(provider: SnapshotProvider | null): void {
  snapshotProvider = provider;
}

export interface CaptureOptions {
  state?: string;
  context?: Record<string, unknown>;
}

export function capture(input: unknown, options: CaptureOptions = {}): ErrorReport {
  const isError = input instanceof Error;
  const message = isError ? input.message : String(input);
  const stack = isError && input.stack ? input.stack : message;
  let snapshot: unknown = null;
  if (snapshotProvider) {
    try {
      snapshot = snapshotProvider();
    } catch (err) {
      snapshot = { error: `snapshotProvider 失败: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return {
    message,
    stack,
    time: Date.now(),
    state: options.state ?? "Unknown",
    context: options.context ?? {},
    snapshot,
  };
}

export function renderText(report: ErrorReport): string {
  const lines = [
    "=== MC Clone 崩溃报告 ===",
    `错误信息: ${report.message}`,
    `游戏状态: ${report.state}`,
    `发生时间: ${new Date(report.time).toISOString()}`,
    `上下文: ${JSON.stringify(report.context)}`,
    "--- 栈信息 ---",
    report.stack,
    "--- 世界快照 ---",
    JSON.stringify(report.snapshot, null, 2),
    "--- 恢复指引 ---",
    "可点击下方按钮导出世界快照 JSON，然后重新加载页面或重建世界。",
  ];
  return lines.join("\n");
}

export interface CrashEventTarget {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface CrashInstallHandlers {
  state?: () => string;
  context?: () => Record<string, unknown>;
  onCrash?: (report: ErrorReport, raw: unknown) => void;
}

function describeEvent(event: unknown): unknown {
  if (event && typeof event === "object") {
    const e = event as { error?: unknown; reason?: unknown; message?: unknown };
    if ("reason" in e && e.reason !== undefined) return e.reason;
    if ("error" in e && e.error !== undefined) return e.error;
    if ("message" in e && e.message !== undefined) return e.message;
  }
  return event;
}

export function install(target: CrashEventTarget, handlers: CrashInstallHandlers = {}): () => void {
  const onError = (event: unknown) => {
    try {
      const raw = describeEvent(event);
      const report = capture(raw, {
        state: handlers.state?.(),
        context: handlers.context?.(),
      });
      handlers.onCrash?.(report, raw);
    } catch (err) {
      console.error("CrashHandler 内部错误:", err);
    }
  };
  const onRejection = (event: unknown) => {
    onError(event);
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}

