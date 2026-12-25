import { describe, expect, it } from 'vitest';
import { capture, install, renderText, setSnapshotProvider } from '@mc/core';

class FakeTarget {
  listeners = new Map<string, Array<(event: unknown) => void>>();
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((item) => item !== listener));
  }
  dispatch(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

describe('core/errors', () => {
  it('捕获错误并生成报告', () => {
    setSnapshotProvider(null);
    const error = new Error('boom');
    const report = capture(error, { state: 'Playing', where: 'test', renderDistance: 8 }, 1234);
    expect(report.message).toBe('boom');
    expect(report.state).toBe('Playing');
    expect(report.context.renderDistance).toBe(8);
    expect(report.context.where).toBe('test');
    expect(report.stack).toContain('boom');
    expect(report.time).toBe(1234);
    expect(Object.keys(report).sort()).toEqual(['context', 'message', 'snapshot', 'stack', 'state', 'time']);
  });

  it('非 Error 输入也能处理', () => {
    const report = capture('字符串错误', { state: 'Menu', where: 'test' });
    expect(report.message).toBe('字符串错误');
    expect(report.stack).toContain('字符串错误');
  });

  it('快照钩子与渲染文本', () => {
    setSnapshotProvider(() => ({ seed: 42, tick: 7 }));
    const report = capture(new Error('boom'), { state: 'Playing', where: 'test' });
    expect(report.snapshot).toEqual({ seed: 42, tick: 7 });
    const text = renderText(report);
    expect(text).toContain('世界快照');
    expect(text).toContain('boom');
    expect(text).toContain('恢复建议');
    setSnapshotProvider(null);
  });

  it('全局边界注册两类监听且监听器抛异常不递归', () => {
    const target = new FakeTarget();
    let calls = 0;
    const uninstall = install(target, {
      state: () => 'Loading',
      onError: () => {
        calls++;
        throw new Error('handler exploded');
      },
    });
    expect([...target.listeners.keys()].sort()).toEqual(['error', 'unhandledrejection']);
    expect(() => target.dispatch('error', { error: new Error('raw boom') })).not.toThrow();
    expect(calls).toBe(1);
    expect(() => target.dispatch('unhandledrejection', { reason: 'rejected' })).not.toThrow();
    expect(calls).toBe(2);
    uninstall();
    target.dispatch('error', { error: new Error('after uninstall') });
    expect(calls).toBe(2);
  });
});
