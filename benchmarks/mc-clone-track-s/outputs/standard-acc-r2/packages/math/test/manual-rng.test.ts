import { describe, expect, it } from 'vitest';
import { Rng, RngStreams } from '../src/rng';

describe('P1-009 权重采样与多路 RNG 派生', () => {
  it('nextWeighted [1,3] 抽 1000 次 index=1 占比在 [0.68,0.78]', () => {
    const rng = new Rng(2024);
    let indexOne = 0;
    for (let i = 0; i < 1000; i++) {
      const index = rng.nextWeighted([1, 3]);
      expect(index === 0 || index === 1).toBe(true);
      if (index === 1) indexOne++;
    }
    const ratio = indexOne / 1000;
    expect(ratio).toBeGreaterThanOrEqual(0.68);
    expect(ratio).toBeLessThanOrEqual(0.78);
  });

  it('RngStreams 派生多路互不影响且与创建顺序无关', () => {
    const forward = new RngStreams(4242);
    const worldgen = forward.stream('worldgen');
    const entities = forward.stream('entities');
    const seqW1 = Array.from({ length: 16 }, () => worldgen.nextUint32());
    const seqE1 = Array.from({ length: 16 }, () => entities.nextUint32());

    const reverse = new RngStreams(4242);
    const entitiesA = reverse.stream('entities');
    const worldgenB = reverse.stream('worldgen');
    const seqE2 = Array.from({ length: 16 }, () => entitiesA.nextUint32());
    const seqW2 = Array.from({ length: 16 }, () => worldgenB.nextUint32());

    expect(seqW1).toEqual(seqW2);
    expect(seqE1).toEqual(seqE2);
    expect(seqW1).not.toEqual(seqE1);
    expect(forward.stream('worldgen')).toBe(worldgen);
    expect(forward.names()).toEqual(['entities', 'worldgen']);
  });
});
