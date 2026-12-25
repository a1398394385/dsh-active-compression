import { describe, expect, it } from "vitest";
import { Rng } from "@mc/math";
import { ScheduledTickQueue, TagCycleError, TagStore } from "@mc/world";

describe("标签系统", () => {
  it("三层嵌套展开结果与手工展开集合相等", () => {
    const store = new TagStore();
    store.define("leaf", ["mc:sand", "mc:gravel"]);
    store.define("mid", ["#leaf", "mc:dirt"]);
    store.define("top", ["#mid", "mc:stone"]);
    const expanded = [...store.expand("#top")].sort();
    expect(expanded).toEqual(["mc:dirt", "mc:gravel", "mc:sand", "mc:stone"]);
    expect([...store.expand("#mid")].sort()).toEqual(["mc:dirt", "mc:gravel", "mc:sand"]);
    expect([...store.expand("leaf")].sort()).toEqual(["mc:gravel", "mc:sand"]);
  });

  it("循环引用抛 TagCycleError", () => {
    const store = new TagStore();
    store.define("a", ["#b"]);
    store.define("b", ["#a"]);
    expect(() => store.expand("#a")).toThrow(TagCycleError);
  });

  it("未知标签返回空集合", () => {
    const store = new TagStore();
    const result = store.expand("#nope");
    expect(result).toBeInstanceOf(Set);
    expect(result.size).toBe(0);
  });
});

describe("ScheduledTickQueue", () => {
  it("1000 条随机入队后出队有序", () => {
    const queue = new ScheduledTickQueue();
    const rng = new Rng(12345);
    for (let i = 0; i < 1000; i++) {
      queue.schedule({ x: i, y: 0, z: 0, tick: rng.nextInt(500), type: "test" });
    }
    expect(queue.size).toBe(1000);
    const due = queue.pollDue(1000);
    expect(due).toHaveLength(1000);
    for (let i = 1; i < due.length; i++) {
      expect(due[i]!.tick).toBeGreaterThanOrEqual(due[i - 1]!.tick);
    }
    expect(queue.size).toBe(0);
  });

  it("同 tick 下按 priority 再按入队序号稳定排序", () => {
    const queue = new ScheduledTickQueue();
    const tick = 100;
    queue.schedule({ x: 1, y: 0, z: 0, tick, priority: 0, seq: 5 });
    queue.schedule({ x: 2, y: 0, z: 0, tick, priority: 1, seq: 1 });
    queue.schedule({ x: 3, y: 0, z: 0, tick, priority: 1, seq: 2 });
    const due = queue.pollDue(100);
    expect(due.map((entry) => entry.x)).toEqual([2, 3, 1]);
    expect(due.map((entry) => entry.priority)).toEqual([1, 1, 0]);
    expect(due.map((entry) => entry.seq)).toEqual([1, 2, 5]);
  });

  it("同坐标去重且 can 查询", () => {
    const queue = new ScheduledTickQueue();
    expect(queue.can(3, 4, 5)).toBe(true);
    expect(queue.canSchedule(3, 4, 5)).toBe(true);
    queue.schedule({ x: 3, y: 4, z: 5, tick: 20 });
    queue.schedule({ x: 3, y: 4, z: 5, tick: 30 });
    expect(queue.size).toBe(1);
    expect(queue.has(3, 4, 5)).toBe(true);
    expect(queue.can(3, 4, 5)).toBe(false);
    expect(queue.pollDue(19)).toHaveLength(0);
    expect(queue.pollDue(20)).toHaveLength(1);
    expect(queue.size).toBe(0);
    expect(queue.can(3, 4, 5)).toBe(true);
  });
});
