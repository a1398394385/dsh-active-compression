import { describe, expect, it } from 'vitest';
import { SeededRng } from '@mc/math';
import { blocks } from '@mc/core';
import { Section } from '@mc/world';

describe('world/million', () => {
  it('100 万次随机读写不变量 0 失配', () => {
    const section = new Section(0);
    const rng = new SeededRng(20260101);
    const states = [0, blocks.stateOf('stone'), blocks.stateOf('dirt'), blocks.stateOf('grass_block'), blocks.stateOf('sand')];
    const model = new Uint16Array(4096);
    let mismatches = 0;
    for (let i = 0; i < 1000000; i++) {
      const x = rng.nextInt(16);
      const y = rng.nextInt(16);
      const z = rng.nextInt(16);
      const state = states[rng.nextInt(states.length)] ?? 0;
      section.setLocal(x, y, z, state);
      if (section.getLocal(x, y, z) !== state) mismatches++;
      model[(y << 8) | (z << 4) | x] = state;
    }
    expect(mismatches).toBe(0);
    for (let i = 0; i < 4096; i++) {
      const x = i & 15;
      const z = (i >> 4) & 15;
      const y = (i >> 8) & 15;
      if (section.getLocal(x, y, z) !== (model[i] ?? 0)) mismatches++;
    }
    let nonAir = 0;
    for (let i = 0; i < 4096; i++) if ((model[i] ?? 0) !== 0) nonAir++;
    expect(mismatches).toBe(0);
    expect(section.nonAirCount).toBe(nonAir);
    expect(section.bits).toBeGreaterThanOrEqual(4);
  }, 30000);
});
