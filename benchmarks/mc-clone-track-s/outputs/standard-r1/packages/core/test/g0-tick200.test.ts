import { describe, expect, it } from "vitest";
import { FixedTickLoop, TICK_MS } from "@mc/core";

describe("G0 fixed tick 200", () => {
  it("连续运行 200 tick 计数与步长正确", () => {
    const seen: number[] = [];
    const loop = new FixedTickLoop({
      onTick: (tick) => {
        seen.push(tick);
      },
    });
    for (let i = 0; i < 200; i++) {
      expect(loop.update(TICK_MS)).toBe(1);
    }
    expect(loop.ticks).toBe(200);
    expect(seen).toHaveLength(200);
    expect(seen[0]).toBe(1);
    expect(seen[199]).toBe(200);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]! - seen[i - 1]!).toBe(1);
    }
    expect(loop.alpha).toBe(0);
  });
});

