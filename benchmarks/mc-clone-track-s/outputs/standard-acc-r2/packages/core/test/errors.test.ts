import { afterEach, describe, expect, it } from 'vitest';
import {
  captureError,
  installCrashHandler,
  renderText,
  setSnapshotProvider,
  type CrashReport,
} from '../src/errors';

afterEach(() => {
  setSnapshotProvider(null);
});

describe('错误边界与崩溃报告', () => {
  it('捕获错误并生成报告', () => {
    const report = captureError(new Error('boom'), 'Playing', { renderDistance: 8, where: 'test' });
    expect(report.message).toBe('boom');
    expect(report.state).toBe('Playing');
    expect(report.context.renderDistance).toBe(8);
    expect(report.context.where).toBe('test');
    expect(report.stack).toContain('boom');
    for (const key of ['message', 'stack', 'time', 'state', 'context', 'snapshot']) {
      expect(report).toHaveProperty(key);
    }
    expect(Object.keys(report)).toHaveLength(6);
  });

  it('非 Error 输入也能处理', () => {
    const report = captureError('字符串错误');
    expect(report.message).toBe('字符串错误');
    expect(report.stack).toContain('字符串错误');
  });

  it('renderText 含世界快照且 snapshotProvider 注入快照', () => {
    setSnapshotProvider(() => ({ seed: 42, tick: 120 }));
    const report = captureError(new Error('snap'), 'Loading', { where: 'unit' });
    expect(report.snapshot).toEqual({ seed: 42, tick: 120 });
    const text = renderText(report);
    expect(text).toContain('世界快照');
    expect(text).toContain('"seed":42');
    expect(text).toContain('snap');
  });

  it('install 注册 error 与 unhandledrejection 且监听器抛异常不递归崩溃', () => {
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const target = {
      addEventListener(type: string, listener: (event: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        const list = listeners.get(type) ?? [];
        listeners.set(type, list.filter((item) => item !== listener));
      },
    };
    const reports: CrashReport[] = [];
    let throwInHandler = true;
    const uninstall = installCrashHandler({
      target,
      getState: () => 'Playing',
      getContext: () => ({ renderDistance: 8 }),
      onCrash: (report) => {
        reports.push(report);
        if (throwInHandler) {
          throwInHandler = false;
          throw new Error('处理器内部异常');
        }
      },
    });
    expect(listeners.get('error')).toHaveLength(1);
    expect(listeners.get('unhandledrejection')).toHaveLength(1);
    expect(() => listeners.get('error')![0]!({ error: new Error('boom') })).not.toThrow();
    expect(reports).toHaveLength(1);
    expect(reports[0]!.context.where).toBe('error');
    expect(reports[0]!.context.renderDistance).toBe(8);
    expect(() => listeners.get('error')![0]!({ error: new Error('boom2') })).not.toThrow();
    expect(reports).toHaveLength(2);
    expect(() => listeners.get('unhandledrejection')![0]!({ reason: new Error('rej') })).not.toThrow();
    expect(reports).toHaveLength(3);
    uninstall();
    expect(listeners.get('error')).toHaveLength(0);
    expect(listeners.get('unhandledrejection')).toHaveLength(0);
  });
});
