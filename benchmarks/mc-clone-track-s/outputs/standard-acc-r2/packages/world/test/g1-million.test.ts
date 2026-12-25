import { describe, expect, it } from 'vitest';
import { Rng } from '@mc/math';
import { Section, sectionLocalIndex } from '../src/section';

describe('G1 百万次随机读写不变量', () => {
  it('100 万次 Section 随机 set/get 与模型 0 失配', () => {
    const section = new Section(0);
    const model = new Uint16Array(4096);
    const rng = new Rng(12345);
    let mismatches = 0;
    for (let i = 0; i < 1000000; i++) {
      const x = rng.nextInt(16);
      const y = rng.nextInt(16);
      const z = rng.nextInt(16);
      const stateId = rng.nextInt(40);
      section.setLocal(x, y, z, stateId);
      model[sectionLocalIndex(x, y, z)] = stateId;
      if (section.getLocal(x, y, z) !== stateId) mismatches++;
    }
    let nonAir = 0;
    for (let i = 0; i < 4096; i++) {
      if (model[i] !== 0) nonAir++;
      if (section.getLocalByIndex(i) !== model[i]) mismatches++;
    }
    expect(section.nonAirCount).toBe(nonAir);
    expect(mismatches).toBe(0);
  }, 60000);
});
