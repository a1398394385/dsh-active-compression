import { describe, expect, it } from 'vitest';
import { SeededRng } from '@mc/math';
import { TagCycleError, TagRegistry } from '@mc/core';
import { ScheduledTickQueue } from '@mc/world';

describe('world/tags', () => {
  it('三层嵌套展开结果与手工展开集合相等', () => {
    const tags = new TagRegistry();
    tags.define('#leaf', ['mc:dirt', 'mc:stone']);
    tags.define('#mid', ['#leaf', 'mc:gravel']);
    tags.define('#top', ['#mid', 'mc:sand']);
    const expanded = [...tags.expand('#top')].sort();
    expect(expanded).toEqual(['mc:dirt', 'mc:gravel', 'mc:sand', 'mc:stone']);
    expect(expanded).toHaveLength(4);
  });

  it('循环引用抛 TagCycleError', () => {
    const tags = new TagRegistry();
    tags.define('#a', ['#b']);
    tags.define('#b', ['#a']);
    expect(() => tags.expand('#a')).toThrow(TagCycleError);
  });

  it('未知标签返回空集合', () => {
    const tags = new TagRegistry();
    const result = tags.expand('#nope');
    expect(result.size).toBe(0);
  });
});

describe('world/ticks', () => {
  it('1000 条随机入队后出队有序', () => {
    const queue = new ScheduledTickQueue();
    const rng = new SeededRng(2021);
    for (let i = 0; i < 1000; i++) {
      queue.push({ x: i, y: 0, z: 0, tick: rng.nextInt(500) });
    }
    expect(queue.size).toBe(1000);
    const due = queue.pollDue(1000);
    expect(due).toHaveLength(1000);
    expect(queue.size).toBe(0);
    for (let i = 1; i < due.length; i++) {
      expect((due[i] as { tick: number }).tick).toBeGreaterThanOrEqual((due[i - 1] as { tick: number }).tick);
    }
  });

  it('同 tick 下按 priority 再按入队序号稳定排序', () => {
    const queue = new ScheduledTickQueue();
    queue.push({ x: 1, y: 0, z: 0, tick: 10, priority: 0, seq: 5 });
    queue.push({ x: 2, y: 0, z: 0, tick: 10, priority: 1, seq: 1 });
    queue.push({ x: 3, y: 0, z: 0, tick: 10, priority: 1, seq: 2 });
    const due = queue.pollDue(10);
    expect(due.map((entry) => entry.x)).toEqual([2, 3, 1]);
  });

  it('同坐标去重且 can 查询', () => {
    const queue = new ScheduledTickQueue();
    expect(queue.can(1, 2, 3)).toBe(true);
    expect(queue.schedule(1, 2, 3, 100)).toBe(true);
    expect(queue.can(1, 2, 3)).toBe(false);
    expect(queue.schedule(1, 2, 3, 200)).toBe(false);
    expect(queue.size).toBe(1);
    expect(queue.pollDue(100)).toHaveLength(1);
    expect(queue.can(1, 2, 3)).toBe(true);
    expect(queue.size).toBe(0);
  });
});
