import { describe, expect, it } from "vitest";
import { DEFAULT_RANDOM_TICK_SPEED } from "@mc/core";
import { RandomSource } from "@mc/math";
import { Section, pickRandomTickPositions, runRandomTicks } from "@mc/world";

describe("随机刻选择器", () => {
  it("随机刻位置可复现", () => {
    const a = pickRandomTickPositions(RandomSource.fromNumber(9), 100);
    const b = pickRandomTickPositions(RandomSource.fromNumber(9), 100);
    expect(a).toEqual(b);
    expect(a).toHaveLength(100);
    for (const pos of a) {
      expect(pos.x).toBeGreaterThanOrEqual(0);
      expect(pos.x).toBeLessThan(16);
      expect(pos.y).toBeGreaterThanOrEqual(0);
      expect(pos.y).toBeLessThan(16);
      expect(pos.z).toBeGreaterThanOrEqual(0);
      expect(pos.z).toBeLessThan(16);
    }
  });

  it("每分区每 tick 抽样 randomTickSpeed 次且位置确定", () => {
    const sectionA = new Section(0);
    const sectionB = new Section(0);
    const resultA = runRandomTicks(sectionA, RandomSource.fromNumber(9), 5);
    const resultB = runRandomTicks(sectionB, RandomSource.fromNumber(9), 5);
    expect(resultA.sampled).toBe(5);
    expect(DEFAULT_RANDOM_TICK_SPEED).toBe(3);
    expect(resultA.positions).toEqual(resultB.positions);
    expect(resultA.positions).toEqual(pickRandomTickPositions(RandomSource.fromNumber(9), 5));
    expect(new Set(resultA.positions.map((p) => `${p.x},${p.y},${p.z}`)).size).toBe(5);
  });

  it("runRandomTicks 返回抽样数/变化列表/回调，同种子结果一致", () => {
    const makeSection = (): Section => {
      const section = new Section(0);
      section.fillBlockLight(0);
      for (let x = 0; x < 16; x++) {
        for (let y = 0; y < 16; y++) {
          for (let z = 0; z < 16; z++) section.setLocal(x, y, z, 1);
        }
      }
      return section;
    };
    const callback = (_pos: { x: number; y: number; z: number }, state: number): number =>
      state === 1 ? 2 : 1;
    const a = runRandomTicks(makeSection(), RandomSource.fromNumber(123), 3, callback);
    const b = runRandomTicks(makeSection(), RandomSource.fromNumber(123), 3, callback);
    expect(a).toEqual(b);
    expect(a.sampled).toBe(3);
    expect(a.callbacks).toBe(3);
    expect(a.changes).toHaveLength(3);
    expect(a.changes.every((c) => c.from === 1 && c.to === 2)).toBe(true);
    expect(DEFAULT_RANDOM_TICK_SPEED).toBe(3);
  });
});
