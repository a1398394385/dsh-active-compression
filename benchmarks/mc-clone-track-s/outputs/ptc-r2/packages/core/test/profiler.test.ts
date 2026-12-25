import { describe, expect, it } from 'vitest';
import { Profiler } from '@mc/core';

describe('core/profiler', () => {
  it('record/get/snapshot/reset 维护 ScopeStat 四字段', () => {
    const profiler = new Profiler();
    profiler.record('render', 4);
    profiler.record('render', 8);
    const stat = profiler.get('render');
    expect(stat).toEqual({ last: 8, avg: 6, max: 8, calls: 2 });
    const snapshot = profiler.snapshot();
    expect(snapshot.scopes.render?.calls).toBe(2);
    expect(snapshot.frames.samples).toBe(2);
    expect(snapshot.frames.avgMs).toBe(6);
    profiler.reset();
    expect(profiler.get('render')).toBeUndefined();
    expect(profiler.snapshot().frames.samples).toBe(0);
  });

  it('begin/end/time 与 7 个公开方法齐备', () => {
    const profiler = new Profiler();
    for (const name of ['begin', 'end', 'record', 'time', 'get', 'snapshot', 'reset'] as const) {
      expect(typeof (profiler as unknown as Record<string, unknown>)[name]).toBe('function');
    }
    const value = profiler.time('work', () => 42);
    expect(value).toBe(42);
    expect(profiler.get('work')?.calls).toBe(1);
    profiler.begin('scope');
    const elapsed = profiler.end('scope');
    expect(elapsed).toBeGreaterThanOrEqual(0);
    expect(profiler.get('scope')?.calls).toBe(1);
  });
});
