import { describe, expect, it } from "vitest";
import * as core from "@mc/core";

describe("core constants", () => {
  it("导出至少 30 个核心常量", () => {
    const count = Object.keys(core).length;
    expect(count).toBeGreaterThanOrEqual(30);
  });

  it("关键尺度常量精确", () => {
    expect(core.TICK_RATE).toBe(20);
    expect(core.TICK_MS).toBe(50);
    expect(core.MAX_TICKS_PER_UPDATE).toBe(5);
    expect(core.SECTION_SIZE).toBe(16);
    expect(core.CHUNK_SIZE).toBe(16);
    expect(core.WORLD_MIN_Y).toBe(-64);
    expect(core.WORLD_MAX_Y).toBe(320);
    expect(core.WORLD_HEIGHT).toBe(384);
    expect(core.SECTION_COUNT).toBe(24);
    expect(core.PLAYER_REACH_SURVIVAL).toBe(4.5);
    expect(core.PLAYER_REACH_CREATIVE).toBe(5.0);
    expect(core.MAX_STACK).toBe(64);
  });
});

