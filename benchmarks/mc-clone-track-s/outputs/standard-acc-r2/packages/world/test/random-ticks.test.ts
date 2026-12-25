import { describe, expect, it } from 'vitest';
import { defaultState } from '@mc/core';
import { Section } from '../src/section';
import { RandomSource, pickRandomTickPositions, runRandomTicks } from '../src/randomTicks';

describe('随机刻', () => {
  it('随机刻位置可复现', () => {
    const first = pickRandomTickPositions(RandomSource.fromNumber(9), 100);
    const second = pickRandomTickPositions(RandomSource.fromNumber(9), 100);
    expect(first).toEqual(second);
    expect(first).toHaveLength(100);
    for (const pos of first) {
      expect(pos.x).toBeGreaterThanOrEqual(0);
      expect(pos.x).toBeLessThan(16);
      expect(pos.y).toBeGreaterThanOrEqual(0);
      expect(pos.y).toBeLessThan(16);
      expect(pos.z).toBeGreaterThanOrEqual(0);
      expect(pos.z).toBeLessThan(16);
    }
  });

  it('每分区每 tick 抽样 randomTickSpeed 次且位置确定', () => {
    const section = new Section(0);
    const seen: Array<{ x: number; y: number; z: number }> = [];
    const result = runRandomTicks(section, RandomSource.fromNumber(9), {
      randomTickSpeed: 4,
      callback: (position) => seen.push({ ...position }),
    });
    expect(result.sampled).toBe(4);
    expect(seen).toHaveLength(4);
    expect(seen).toEqual(pickRandomTickPositions(RandomSource.fromNumber(9), 4));
  });

  it('runRandomTicks 返回抽样数/变化列表/回调，同种子结果一致', () => {
    const makeSection = (): Section => {
      const section = new Section(0);
      const grass = defaultState('grass_block');
      const dirt = defaultState('dirt');
      for (let i = 0; i < 64; i++) {
        section.setLocal(i % 16, Math.floor(i / 16), 0, i % 2 === 0 ? grass : dirt);
      }
      return section;
    };
    const run = () => {
      const section = makeSection();
      let callbacks = 0;
      const result = runRandomTicks(section, RandomSource.fromNumber(77), {
        randomTickSpeed: 12,
        callback: () => {
          callbacks++;
        },
        handler: (stateId) => (stateId === defaultState('grass_block') ? defaultState('dirt') : stateId),
      });
      return { result, callbacks, nonAir: section.nonAirCount };
    };
    const first = run();
    const second = run();
    expect(first.result.sampled).toBe(12);
    expect(first.callbacks).toBe(12);
    expect(first.result).toEqual(second.result);
    expect(first.nonAir).toBe(second.nonAir);
    expect(first.result.changes.length).toBeGreaterThanOrEqual(0);
  });
});
