import { describe, expect, it } from "vitest";
import { Profiler } from "@mc/core";

describe("profiler", () => {
  it("提供 begin/end/record/time/get/snapshot/reset 7 个方法并统计 ScopeStat", () => {
    let clock = 0;
    const profiler = new Profiler(() => clock);
    profiler.begin("frame");
    clock = 4;
    expect(profiler.end("frame")).toBe(4);
    clock = 10;
    expect(profiler.time("frame", () => {
      clock = 16;
      return 42;
    })).toBe(42);
    profiler.record("frame", 6);
    const stat = profiler.get("frame");
    expect(stat).toEqual({ last: 6, avg: 16 / 3, max: 6, calls: 3 });
    expect(profiler.snapshot().frame).toEqual(stat);
    profiler.reset();
    expect(profiler.get("frame")).toBeUndefined();
    expect(profiler.snapshot()).toEqual({});
  });

  it("record 更新 last/avg/max/calls", () => {
    const profiler = new Profiler(() => 0);
    profiler.record("render", 2);
    profiler.record("render", 4);
    profiler.record("render", 9);
    const stat = profiler.get("render");
    expect(stat?.last).toBe(9);
    expect(stat?.max).toBe(9);
    expect(stat?.calls).toBe(3);
    expect(stat?.avg).toBeCloseTo(5, 10);
  });
});
