import { describe, expect, it } from 'vitest';
import { LIGHT_SECTION_BYTES } from '@mc/core';
import { Rng } from '@mc/math';
import {
  BitStorage,
  DEFAULT_PALETTE_THRESHOLD,
  Palette,
  type PaletteMode,
} from '../src/storage';
import { Section, sectionLocalIndex } from '../src/section';
import { LightArray } from '../src/light';

describe('BitStorage', () => {
  for (const bits of [1, 2, 3, 4, 5, 6, 8, 16]) {
    it(`${bits} 位随机读写 10 万次无错`, () => {
      const storage = new BitStorage(bits, 4096);
      const model = new Uint16Array(4096);
      const rng = new Rng(1000 + bits);
      const maxValue = bits === 16 ? 65535 : (1 << bits) - 1;
      for (let i = 0; i < 100000; i++) {
        const index = rng.nextInt(4096);
        const value = rng.nextInt(maxValue + 1);
        storage.set(index, value);
        model[index] = value;
      }
      for (let i = 0; i < 4096; i++) {
        expect(storage.get(i)).toBe(model[i]);
      }
    });
  }

  it('内存符合预期（16 位 4096 项 = 8KB）', () => {
    expect(new BitStorage(16, 4096).byteSize).toBe(8192);
    expect(new BitStorage(4, 4096).byteSize).toBe(2048);
    expect(new BitStorage(1, 4096).byteSize).toBe(512);
    expect(new BitStorage(8, 4096).byteSize).toBe(4096);
  });

  it('越界与超值抛错', () => {
    const storage = new BitStorage(4, 16);
    expect(() => storage.get(16)).toThrow();
    expect(() => storage.get(-1)).toThrow();
    expect(() => storage.set(0, 16)).toThrow();
    expect(() => storage.set(16, 0)).toThrow();
    expect(() => new BitStorage(7, 16)).toThrow();
    storage.set(0, 15);
    expect(storage.get(0)).toBe(15);
  });
});

describe('Palette', () => {
  it('线性调色板映射恒等', () => {
    const palette = new Palette(32);
    expect(palette.paletteMode).toBe('linear');
    expect(palette.isGlobal).toBe(false);
    for (let i = 0; i < 20; i++) {
      const value = i * 7 + 3;
      const id = palette.idFor(value);
      expect(palette.valueFor(id)).toBe(value);
    }
    expect(palette.isGlobal).toBe(false);
    expect(palette.size).toBe(20);
  });

  it('超过阈值升级为全局且现有映射不变', () => {
    const palette = new Palette(8);
    for (let value = 0; value < 8; value++) palette.idFor(value);
    expect(palette.isGlobal).toBe(false);
    const before = Array.from({ length: 8 }, (_, value) => palette.idFor(value));
    palette.idFor(8);
    expect(palette.isGlobal).toBe(true);
    expect(palette.paletteMode).toBe('global');
    for (let value = 0; value < 9; value++) {
      expect(palette.valueFor(palette.idFor(value))).toBe(value);
    }
    expect(before).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('重复值不新增条目', () => {
    const palette = new Palette();
    expect(DEFAULT_PALETTE_THRESHOLD).toBe(32);
    palette.idFor(7);
    palette.idFor(7);
    palette.idFor(7);
    expect(palette.size).toBe(1);
    expect(palette.bitsNeeded).toBe(4);
  });

  it('三种调色板模式与按基数选择/升级降级', () => {
    const linear = Palette.fromValues([1, 2, 3], { linearThreshold: 8, hashThreshold: 20 });
    expect(linear.paletteMode).toBe('linear');
    expect(linear.isGlobal).toBe(false);

    const hash = Palette.fromValues(
      Array.from({ length: 12 }, (_, i) => i * 2),
      { linearThreshold: 8, hashThreshold: 20 },
    );
    expect(hash.paletteMode).toBe('hash');
    expect(hash.isGlobal).toBe(false);
    for (let i = 0; i < 12; i++) {
      const value = i * 2;
      expect(hash.valueFor(hash.idFor(value))).toBe(value);
    }

    const global = Palette.fromValues(
      Array.from({ length: 30 }, (_, i) => i),
      { linearThreshold: 8, hashThreshold: 20 },
    );
    expect(global.paletteMode).toBe('global');
    expect(global.isGlobal).toBe(true);
    expect(global.idFor(17)).toBe(17);
    expect(global.valueFor(17)).toBe(17);

    const downgraded = Palette.fromValues([9, 10], { linearThreshold: 8, hashThreshold: 20 });
    expect(downgraded.paletteMode).toBe('linear');

    const hashPalette = new Palette(8, 'hash' as PaletteMode, 10);
    for (let i = 0; i < 10; i++) hashPalette.idFor(i);
    expect(hashPalette.paletteMode).toBe('hash');
    hashPalette.idFor(10);
    expect(hashPalette.isGlobal).toBe(true);

    const explicitGlobal = new Palette(32, 'global');
    expect(explicitGlobal.isGlobal).toBe(true);
  });
});

describe('Section', () => {
  it('16³ 随机读写不变量通过', () => {
    const section = new Section(0);
    const model = new Uint16Array(4096);
    const rng = new Rng(9001);
    for (let i = 0; i < 20000; i++) {
      const x = rng.nextInt(16);
      const y = rng.nextInt(16);
      const z = rng.nextInt(16);
      const stateId = rng.nextInt(40);
      section.setLocal(x, y, z, stateId);
      model[sectionLocalIndex(x, y, z)] = stateId;
      expect(section.getLocal(x, y, z)).toBe(stateId);
    }
    let expectedNonAir = 0;
    for (let index = 0; index < 4096; index++) {
      if (model[index] !== 0) expectedNonAir++;
    }
    expect(section.nonAirCount).toBe(expectedNonAir);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
          expect(section.getLocal(x, y, z)).toBe(model[sectionLocalIndex(x, y, z)]);
        }
      }
    }
  });

  it('空 Section 内存 < 4KB，全满 < 12KB', () => {
    const empty = new Section(0);
    expect(empty.byteSize).toBeLessThan(4096);
    expect(empty.nonAirCount).toBe(0);
    expect(empty.bits).toBe(0);

    const full = new Section(1);
    let count = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
          full.setLocal(x, y, z, 1 + (count % 60));
          count++;
        }
      }
    }
    expect(full.nonAirCount).toBe(4096);
    expect(full.byteSize).toBeLessThan(12288);
  });

  it('调色板增长时位宽自动升级且数据不丢', () => {
    const section = new Section(2);
    const cells: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 40; i++) {
      const x = i % 16;
      const y = Math.floor(i / 16);
      const z = 0;
      const stateId = i + 1;
      section.setLocal(x, y, z, stateId);
      cells.push([x, y, z, stateId]);
      if (i === 16) expect(section.bits).toBeGreaterThanOrEqual(5);
    }
    expect(section.bits).toBeGreaterThanOrEqual(6);
    for (const [x, y, z, stateId] of cells) {
      expect(section.getLocal(x, y, z)).toBe(stateId);
    }
  });

  it('随机刻队列为 Uint8Array(4096)', () => {
    const section = new Section(3);
    expect(section.randomTicks).toBeInstanceOf(Uint8Array);
    expect(section.randomTicks).toHaveLength(4096);
  });

  it('光照 nibble 读写往返', () => {
    const section = new Section(4);
    for (let i = 0; i < 100; i++) {
      const x = i % 16;
      const y = Math.floor(i / 16) % 16;
      const z = 0;
      const value = i % 16;
      section.setSkyLight(x, y, z, value);
      expect(section.getSkyLight(x, y, z)).toBe(value);
    }
    const light = new LightArray();
    expect(light.data.length).toBe(LIGHT_SECTION_BYTES);
    light.set(0, 15);
    light.set(1, 3);
    expect(light.get(0)).toBe(15);
    expect(light.get(1)).toBe(3);
    expect(() => light.set(0, 16)).toThrow();
    expect(() => light.get(4096)).toThrow();
  });

  it('光照按需分配且每通道 2048B', () => {
    expect(LIGHT_SECTION_BYTES).toBe(2048);
    const section = new Section(5);
    expect(section.hasLight).toBe(false);
    expect(section.byteSize).toBe(0);
    section.setSkyLight(0, 0, 0, 15);
    expect(section.hasLight).toBe(true);
    expect(section.byteSize).toBe(2048);
    section.setBlockLight(1, 2, 3, 8);
    expect(section.getBlockLight(1, 2, 3)).toBe(8);
    expect(section.byteSize).toBe(4096);
  });

  it('批量填充 fillSkyLight 与 fillBlockLight', () => {
    const section = new Section(6);
    section.fillSkyLight(7);
    for (let i = 0; i < 4096; i++) expect(section.getSkyLightAt(i)).toBe(7);
    section.setSkyLightAt(0, 3);
    expect(section.getSkyLightAt(0)).toBe(3);
    expect(section.getSkyLightAt(1)).toBe(7);
    section.fillBlockLight(15);
    for (let i = 0; i < 4096; i++) expect(section.getBlockLightAt(i)).toBe(15);
    section.fillSkyLight(0);
    expect(section.getSkyLightAt(0)).toBe(0);
    expect(section.getSkyLightAt(4095)).toBe(0);
  });
});
