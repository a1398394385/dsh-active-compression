import { describe, expect, it } from 'vitest';
import { RandomSource } from '@mc/math';
import { blocks } from '@mc/core';
import { Section, pickRandomTickPositions, runRandomTicks } from '@mc/world';

describe('world/random-ticks', () => {
  it('随机刻位置可复现', () => {
    const first = pickRandomTickPositions(RandomSource.fromNumber(9), 100);
    const second = pickRandomTickPositions(RandomSource.fromNumber(9), 100);
    expect(first).toEqual(second);
    expect(first).toHaveLength(100);
    for (const pos of first) {
      expect(Number.isInteger(pos.x) && pos.x >= 0 && pos.x < 16).toBe(true);
      expect(Number.isInteger(pos.y) && pos.y >= 0 && pos.y < 16).toBe(true);
      expect(Number.isInteger(pos.z) && pos.z >= 0 && pos.z < 16).toBe(true);
    }
  });

  it('每分区每 tick 抽样 randomTickSpeed 次且位置确定', () => {
    const stone = blocks.stateOf('stone');
    const a = new Section(0);
    const b = new Section(0);
    for (let i = 0; i < 64; i++) { a.setLocal(i & 15, (i >> 4) & 15, 0, stone); b.setLocal(i & 15, (i >> 4) & 15, 0, stone); }
    const ra = runRandomTicks(a, RandomSource.fromNumber(11), 3);
    const rb = runRandomTicks(b, RandomSource.fromNumber(11), 3);
    expect(ra.samples).toBe(3);
    expect(ra.positions).toEqual(rb.positions);
    const r5 = runRandomTicks(new Section(0), RandomSource.fromNumber(12), 5);
    expect(r5.samples).toBe(5);
    expect(r5.positions).toHaveLength(5);
    let sumTicks = 0;
    for (const value of a.randomTicks) sumTicks += value;
    expect(sumTicks).toBe(3);
  });

  it('runRandomTicks 返回抽样数/变化列表/回调，同种子结果一致', () => {
    const stone = blocks.stateOf('stone');
    const dirt = blocks.stateOf('dirt');
    const build = (): Section => {
      const section = new Section(0);
      for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) section.setLocal(x, y, z, stone);
      return section;
    };
    const sectionA = build();
    const sectionB = build();
    let callbackCount = 0;
    const cb = (_pos: { x: number; y: number; z: number }, stateId: number): number => {
      callbackCount++;
      return stateId === stone ? dirt : stateId;
    };
    const resultA = runRandomTicks(sectionA, RandomSource.fromNumber(123), 8, cb);
    const countA = callbackCount;
    callbackCount = 0;
    const resultB = runRandomTicks(sectionB, RandomSource.fromNumber(123), 8, cb);
    expect(resultA.samples).toBe(8);
    expect(countA).toBe(8);
    expect(callbackCount).toBe(8);
    expect(resultA).toEqual(resultB);
    expect(resultA.changes).toHaveLength(8);
    expect(resultA.changes).toEqual(resultB.changes);
    for (const change of resultA.changes) {
      expect(sectionA.getLocal(change.x, change.y, change.z)).toBe(dirt);
    }
  });
});
