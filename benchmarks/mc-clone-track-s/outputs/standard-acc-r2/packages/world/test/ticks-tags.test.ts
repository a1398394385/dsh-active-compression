import { describe, expect, it } from 'vitest';
import { TagCycleError, TagRegistry } from '../src/tags';
import { ScheduledTickQueue } from '../src/ticks';
import { Rng } from '@mc/math';

describe('标签系统', () => {
  it('三层嵌套展开结果与手工展开集合相等', () => {
    const registry = new TagRegistry();
    registry.define('#leaf', ['mc:stone']);
    registry.define('#mid', ['mc:sand', '#leaf', 'mc:dirt']);
    registry.define('#top', ['mc:gravel', '#mid']);
    const expanded = [...registry.expand('#top')].sort();
    expect(expanded).toEqual(['mc:dirt', 'mc:gravel', 'mc:sand', 'mc:stone']);
    expect(expanded).toHaveLength(4);
    expect([...registry.expand('top')].sort()).toEqual(expanded);
  });

  it('循环引用抛 TagCycleError', () => {
    const registry = new TagRegistry();
    registry.define('#a', ['#b']);
    registry.define('#b', ['#a']);
    expect(() => registry.expand('#a')).toThrow(TagCycleError);
  });

  it('未知标签返回空集合', () => {
    const registry = new TagRegistry();
    const result = registry.expand('#nope');
    expect(result.size).toBe(0);
  });
});

describe('计划刻优先队列', () => {
  it('1000 条随机入队后出队有序', () => {
    const queue = new ScheduledTickQueue();
    const rng = new Rng(12345);
    for (let i = 0; i < 1000; i++) {
      queue.schedule(i, 0, 0, rng.nextInt(500), rng.nextInt(3));
    }
    expect(queue.size).toBe(1000);
    const due = queue.pollDue(1000);
    expect(due).toHaveLength(1000);
    for (let i = 1; i < due.length; i++) {
      expect(due[i]!.tick).toBeGreaterThanOrEqual(due[i - 1]!.tick);
    }
    expect(queue.size).toBe(0);
  });

  it('同 tick 下按 priority 再按入队序号稳定排序', () => {
    const queue = new ScheduledTickQueue();
    queue.schedule(1, 0, 0, 10, 0);
    queue.schedule(2, 0, 0, 10, 1);
    queue.schedule(3, 0, 0, 10, 1);
    const due = queue.pollDue(10);
    expect(due.map((entry) => entry.x)).toEqual([2, 3, 1]);
  });

  it('同坐标去重且 can 查询', () => {
    const queue = new ScheduledTickQueue();
    queue.schedule(5, 6, 7, 20, 0);
    expect(queue.has(5, 6, 7)).toBe(true);
    expect(queue.can(5, 6, 7)).toBe(true);
    expect(queue.canSchedule(5, 6, 7)).toBe(true);
    expect(queue.can(5, 6, 8)).toBe(false);
    queue.schedule(5, 6, 7, 20, 0);
    queue.schedule(5, 6, 7, 25, 1);
    expect(queue.size).toBe(1);
    const due = queue.pollDue(20);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ x: 5, y: 6, z: 7, tick: 20 });
  });
});
